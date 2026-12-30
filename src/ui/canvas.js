// Canvas: cartões, conexões, arrastar, conectar, zoom e deslocamento.
import { SEVERITIES, isOpen } from '../analysis/index.js';
import { COMP_DEFS } from '../components/index.js';
import { effective } from '../engine/index.js';
import { hiddenBy, visibleEdges } from '../lab/groups.js';
import { ORIGINS, latencyOrigin, worst } from '../lab/origin.js';
import { pathOf as focusPath } from '../lab/path.js';
import { addComponent, autoConnect, connect, removeComponent, select } from '../design.js';
import { edgeById, nodeById, on, state } from '../state.js';
import { ENTRY_COLORS, focusOn, palette, viewMode } from './appearance.js';
import { ENTRY, CARD, VIEWS, arrowHead, blockFaces, center, edgePoints, shapeOf, unproject } from './projection.js';
import { $, compIcon, esc, formatMs, formatNum, toast } from './dom.js';

const canvas = $('canvas'), world = $('world'), svg = $('arrows-svg');
export const view = { x: 0, y: 0, z: 1 };

// ── O que está à vista: partes recolhidas não aparecem ──
let hidden = new Map(), inside = new Map(), shown = []; // id → raiz; raiz → componentes; conexões desenhadas
export const visibleNodes = () => state.components.filter(c => !hidden.has(c.id));
export const shownEdges = () => shown;
function regroup() {
  hidden = hiddenBy(state.components, state.edges, state.collapsed);
  inside = new Map(state.collapsed.map(id => [id, state.components.filter(c => hidden.get(c.id) === id)]));
}

// ── Foco: o caminho do item selecionado fica aceso; o resto esmaece ──
let path = null;
export const outOfFocus = edgeId => !!path && !path.links.has(edgeId);
function refocus() {
  path = focusOn() && state.selected ? focusPath(state.edges, state.selected) : null;
  const lit = c => !path || path.nodes.has(c.id) || (inside.get(c.id) || []).some(m => path.nodes.has(m.id));
  state.components.forEach(c => c.el?.classList.toggle('dim', !lit(c)));
  state.entry.el.classList.toggle('dim', !lit(state.entry));
}

// ── De onde vem a latência mostrada: só faz sentido quando há código ou medição ──
const MARK = { medido: '●', codigo: '◐', informado: '◆', suposto: '○' };
const HINT = { medido: 'Medido, ou ajustado a uma medição', codigo: 'Estimado com dados lidos do código e volumes reais', informado: 'Informado por alguém', suposto: 'Depende de ao menos um valor suposto' };
const showOrigins = () => state.repos.length > 0 || !!state.calibration;

// ── Viewport ──
function applyView() {
  world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
  const [w, h] = { flat: [40, 40], top: [50, 40], iso: [80, 40] }[viewMode()];
  canvas.style.backgroundSize = `${w * view.z}px ${h * view.z}px`;
  canvas.style.backgroundPosition = `${view.x}px ${view.y}px`;
  $('zoom-label').textContent = Math.round(view.z * 100) + '%';
}
export function toWorld(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  return { x: (clientX - r.left - view.x) / view.z, y: (clientY - r.top - view.y) / view.z };
}
// ponto da tela → posição 2D guardada nos nós
const toPlane = p => { const [x, y] = unproject(viewMode(), p.x, p.y); return { x, y }; };
export function zoomBy(factor, clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  clientX ??= r.left + r.width / 2; clientY ??= r.top + r.height / 2;
  const p = toWorld(clientX, clientY);
  view.z = Math.min(2, Math.max(0.1, view.z * factor));
  view.x = clientX - r.left - p.x * view.z;
  view.y = clientY - r.top - p.y * view.z;
  applyView();
}
export const zoomReset = () => zoomBy(1 / view.z);

// Caixa que envolve todos os nós, em coordenadas do mundo.
export function bounds(pad = 0, box = nodeBox) {
  const boxes = [state.entry, ...visibleNodes()].map(box);
  const x = Math.min(...boxes.map(b => b.x)) - pad, y = Math.min(...boxes.map(b => b.y)) - pad;
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) + pad - x, h: Math.max(...boxes.map(b => b.y + b.h)) + pad - y };
}
export function nodeBox(n) {
  const w = n.el.offsetWidth, h = n.el.offsetHeight, { svg } = VIEWS[viewMode()];
  if (!svg) return { x: n.x, y: n.y, w, h };
  const [cx, cy] = center(viewMode(), n);
  return { x: cx - svg.w / 2, y: cy - svg.floor, w, h };
}
// Caixa no plano 2D, para o que não depende da visão (exportação para Manim)
export const flatBox = n => (viewMode() === 'flat' ? nodeBox(n) : { x: n.x, y: n.y, ...(n.id === 0 ? ENTRY : CARD) });

export function fit() {
  const b = bounds(40), top = $('repo-bar').offsetHeight, W = canvas.clientWidth, H = canvas.clientHeight - 30 - top; // sem cobrir a barra dos repositórios
  view.z = Math.min(1, Math.max(0.1, Math.min(W / b.w, H / b.h)));
  view.x = (W - b.w * view.z) / 2 - b.x * view.z;
  view.y = top + (H - b.h * view.z) / 2 - b.y * view.z;
  applyView();
}

export function centerOn(id) {
  const b = nodeBox(nodeById(id));
  view.z = Math.max(view.z, 0.8);
  view.x = canvas.clientWidth / 2 - (b.x + b.w / 2) * view.z;
  view.y = canvas.clientHeight / 2 - (b.y + b.h / 2) * view.z;
  applyView();
}

// ── Cartões ──
function place(n) {
  const b = nodeBox(n);
  n.el.style.left = b.x + 'px'; n.el.style.top = b.y + 'px';
  n.el.style.zIndex = viewMode() === 'flat' ? '' : Math.max(10, 10000 + Math.round(b.y)); // quem está na frente cobre quem está atrás
}

// Bloco 3D: só é redesenhado quando muda algo visível
export function blockLook(n, colors = palette()) {
  const def = n.id === 0 ? ENTRY_COLORS : COMP_DEFS[n.type], cls = n.el.classList;
  const border = cls.contains('overloaded') || cls.contains('down') ? colors.danger : cls.contains('warning') ? colors.warn : def.border;
  const shape = n.id === 0 ? { round: true, height: 14 } : shapeOf(def.cat);
  const live = state.running && n.metrics;
  return { faces: blockFaces(viewMode(), shape, n.id === 0 ? 1 : (live ? n.metrics.instances : n.config.instances) || 1), fill: colors.faces(border), line: border, height: shape.height };
}
function drawBlock(n) {
  const { svg } = VIEWS[viewMode()], el = n.el.querySelector('.pc-block');
  if (!svg) { if (el.innerHTML) el.innerHTML = n.look = ''; return; }
  const b = blockLook(n), look = JSON.stringify([viewMode(), b]);
  if (look === n.look) return;
  n.look = look;
  el.setAttribute('viewBox', `${-svg.w / 2} ${-svg.floor} ${svg.w} ${svg.h}`);
  el.setAttribute('width', svg.w); el.setAttribute('height', svg.h);
  el.innerHTML = b.faces.map(f => `<path d="${f.d}" fill="${b.fill[f.face]}"${f.face === 'shadow' ? '' : ` stroke="${b.line}" stroke-width="1" stroke-linejoin="round"`}/>`).join('')
    + `<text y="${-b.height + 9}" font-size="26" text-anchor="middle">${n.id === 0 ? '🌍' : esc(compIcon(n))}</text>`;
  if (n.id !== 0) placePort(n);
}
function placePort(n) {
  const port = n.el.querySelector('.port'), { svg } = VIEWS[viewMode()];
  if (!svg) { port.style.cssText = ''; return; }
  const [x, y] = VIEWS[viewMode()].basis(38, 0);
  port.style.cssText = `left:${svg.w / 2 + x - 8}px;top:${svg.floor + y}px;right:auto`;
}

function flag(comp) {
  const list = [comp, ...(inside.get(comp.id) || [])].flatMap(c => c.findings || []).filter(isOpen), worst = SEVERITIES.find(s => list.some(f => f.severity === s));
  const mark = (comp.change ? `<div class="pc-change ${comp.change}">${comp.change}</div>` : '') + (comp.repo ? `<div class="pc-repo">${esc(comp.repo)}</div>` : '');
  return mark + (worst ? `<div class="pc-flag flag ${worst}" title="Problemas encontrados no código">⚠ ${list.length}</div>` : '');
}

function createCard(comp) {
  const def = COMP_DEFS[comp.type], el = document.createElement('div');
  el.className = 'placed-comp';
  el.dataset.comp = comp.id;
  el.innerHTML = `
    <button class="delete-btn" title="Remover" aria-label="Remover">✕</button>
    <div class="pc-flags"></div>
    <button class="pc-group" data-expand="${comp.id}" hidden></button>
    <svg class="pc-block" aria-hidden="true"></svg>
    <div class="pc-header">
      <div class="pc-icon" style="--c:${def.color};--b:${def.border}">${esc(compIcon(comp))}</div>
      <div><div class="pc-name"></div><div class="pc-sub"></div><div class="pc-live"></div></div>
    </div>
    <div class="pc-metrics">
      <div class="pc-metric"><span>RPS</span><span class="v" data-m="rps">0</span></div>
      <div class="pc-metric"><span>Latência <i class="pc-src"></i></span><span class="v" data-m="lat">—</span></div>
      <div class="pc-metric"><span>${def.buffer ? 'Na fila' : 'Carga'}</span><span class="v" data-m="load">0</span></div>
    </div>
    <div class="pc-bar"><div class="pc-bar-fill" style="width:0%"></div></div>
    <div class="port" data-port="${comp.id}" title="Arraste até outro componente para conectar"></div>`;
  el.querySelector('.delete-btn').addEventListener('click', e => { e.stopPropagation(); removeComponent(comp.id); });
  comp.el = el;
  world.appendChild(el);
}

// Selos, que mudam com a revisão e o agrupamento
function decorate(comp) {
  const html = flag(comp), el = comp.el.querySelector('.pc-flags'), group = comp.el.querySelector('.pc-group'), n = inside.get(comp.id)?.length || 0;
  if (el.innerHTML !== html) el.innerHTML = html;
  group.hidden = !n; group.textContent = `＋${n}`; group.title = `Expandir ${n} componentes`;
  comp.el.classList.toggle('grouped', n > 0);
}

export function updateCard(comp) {
  const { el, metrics: m, config } = comp, def = COMP_DEFS[comp.type], live = state.running && m;
  const q = s => el.querySelector(s);
  q('.pc-name').textContent = comp.name;
  q('.pc-name').title = comp.name;
  el.title = `${comp.name} — ${def.label}`;
  const eff = live ? null : effective(comp);
  const members = inside.get(comp.id) || [], latency = live ? (members.length ? m.total : m.latency) : eff.latRead; // recolhido: conta o que está dentro
  const inst = live ? m.instances : config.instances;
  q('.pc-sub').textContent = `${formatNum(live ? m.capacity : eff.capRead)}/s${inst > 1 ? ` · ${inst}×` : ''}`;
  const load = live ? Math.max(m.load, ...members.map(c => (COMP_DEFS[c.type].buffer ? 0 : c.metrics?.load || 0))) : 0, level = load < 60 ? '' : load < 85 ? 'warn' : 'crit';
  q('.pc-live').textContent = live ? `${formatNum(m.rps)}/s · ${formatMs(latency)}` : formatMs(latency);
  q('[data-m=rps]').textContent = live ? formatNum(m.rps) : '0';
  const src = showOrigins() ? worst([comp, ...members].map(latencyOrigin)) : '', lat = q('[data-m=lat]'), mark = q('.pc-src');
  lat.textContent = formatMs(latency);
  if (mark.dataset.src !== src) { mark.dataset.src = src; mark.className = `pc-src ${src}`; mark.textContent = src ? MARK[src] : ''; mark.title = src ? `${ORIGINS[src]}: ${HINT[src]}` : ''; }
  const l = q('[data-m=load]');
  l.textContent = def.buffer ? formatNum(live ? m.backlog : 0) : Math.round(load) + '%';
  l.className = 'v ' + (def.buffer ? (live && m.backlog > 0 ? 'warn' : '') : level);
  const bar = q('.pc-bar-fill');
  bar.style.width = Math.min(load, 100) + '%';
  bar.style.background = { '': 'var(--accent3)', warn: 'var(--warn)', crit: 'var(--danger)' }[level];
  el.classList.toggle('down', config.health === 'down');
  el.classList.toggle('overloaded', load > 105);
  el.classList.toggle('warning', load > 80 && load <= 105);
  drawBlock(comp);
}

// ── Conexões ──
const pathOf = p => `M${p[0]},${p[1]} C${p[2]},${p[3]} ${p[4]},${p[5]} ${p[6]},${p[7]}`;
const geometry = new Map(); // id da conexão → pontos da curva
export const edgeCurve = id => geometry.get(id);
export function pointAt(p, t) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p[0] + b * p[2] + c * p[4] + d * p[6], a * p[1] + b * p[3] + c * p[5] + d * p[7]];
}
export const isAsync = e => e.async || !!COMP_DEFS[nodeById(e.from).type]?.buffer;
export function edgeLabel(e) {
  const parts = [];
  if (e.traffic !== 'all') parts.push(e.traffic === 'read' ? 'leitura' : 'escrita');
  if (e.ratio !== 100) parts.push(e.ratio > 1000 ? `×${formatNum(e.ratio / 100)}` : `${+e.ratio.toPrecision(3)}%`);
  return parts.join(' ');
}

export const labelOf = ({ edge, merged }) => (merged.length > 1 ? `${merged.length} ligações` : edgeLabel(edge));

export function drawEdges(draft) {
  geometry.clear();
  const mode = viewMode(), box = new Map([state.entry, ...state.components].map(n => [n.id, mode === 'flat' ? nodeBox(n) : n]));
  let html = '';
  shown = visibleEdges(state.edges, hidden);
  for (const { from, to, edge: e, merged } of shown) {
    const p = edgePoints(mode, box.get(from), box.get(to));
    merged.forEach(x => geometry.set(x.id, p));
    const d = pathOf(p), sel = state.selected?.kind === 'edge' && state.selected.id === e.id, [mx, my] = pointAt(p, 0.5);
    const dim = path && !merged.some(x => path.links.has(x.id)) ? ' dim' : '';
    html += `${merged.length > 1 ? '' : `<path class="edge-hit" data-edge="${e.id}" d="${d}"/>`}<path class="edge${isAsync(e) ? ' async' : ''}${sel ? ' selected' : ''}${dim}" d="${d}"/>`
      + `<polygon class="edge-head${dim}" points="${arrowHead(mode, p).join(' ')}"/>`
      + `<text class="edge-label${dim}" x="${mx}" y="${my - 5}">${labelOf({ edge: e, merged })}</text>`;
  }
  if (draft) html += `<path class="edge-draft" d="${pathOf(edgePoints(mode, box.get(draft.from), draft.to))}"/>`;
  svg.innerHTML = html;
}

// ── Sincroniza o DOM com o estado ──
function render() {
  regroup();
  const alive = new Set(state.components.map(c => c.el));
  world.querySelectorAll('[data-comp]').forEach(el => { if (!alive.has(el)) el.remove(); });
  state.components.forEach(c => { if (!c.el) createCard(c); c.el.style.display = hidden.has(c.id) ? 'none' : ''; decorate(c); place(c); updateCard(c); });
  place(state.entry); drawBlock(state.entry); placePort(state.entry);
  $('canvas-hint').style.display = state.components.length ? 'none' : '';
  $('comp-count').textContent = state.components.length;
  $('btn-auto').classList.toggle('on', state.auto);
  $('btn-auto').setAttribute('aria-pressed', state.auto);
  $('legend-src').hidden = !showOrigins();
  refocus();
  drawEdges();
}

function highlight() {
  state.components.forEach(c => c.el?.classList.toggle('selected', state.selected?.kind === 'comp' && state.selected.id === c.id));
  refocus();
  if (state.components.every(c => c.el)) drawEdges();
}

// ── Ponteiro: mover cartão, conectar ou deslocar o canvas ──
function track(e, move, end) {
  const up = ev => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); end(ev); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}

function startConnect(e, from) {
  let target = null;
  const setTarget = el => { target?.classList.remove('drop-ok'); target = el; target?.classList.add('drop-ok'); };
  track(e, ev => {
    const p = toWorld(ev.clientX, ev.clientY), el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-comp]');
    setTarget(el && +el.dataset.comp !== from ? el : null);
    drawEdges({ from, to: p });
  }, ev => {
    const to = ev.type === 'pointerup' && target ? +target.dataset.comp : null;
    setTarget(null);
    drawEdges();
    if (to !== null) { const err = connect(from, to); if (err) toast(err); }
  });
}

function startMove(e, node) {
  const sx = e.clientX, sy = e.clientY, ox = node.x, oy = node.y;
  let moved = false;
  track(e, ev => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    const d = toPlane({ x: dx / view.z, y: dy / view.z });
    node.x = ox + d.x; node.y = oy + d.y;
    place(node); autoConnect(); drawEdges();
  }, () => {
    if (!moved) select(node.id ? { kind: 'comp', id: node.id } : null);
  });
}

function startPan(e) {
  const sx = e.clientX - view.x, sy = e.clientY - view.y, x0 = e.clientX, y0 = e.clientY;
  canvas.classList.add('panning');
  track(e, ev => { view.x = ev.clientX - sx; view.y = ev.clientY - sy; applyView(); }, ev => {
    canvas.classList.remove('panning');
    if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) select(null);
  });
}

export function initCanvas({ onExpand }) {
  state.entry.el = $('entry-point');
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    document.activeElement?.blur();
    const t = e.target, port = t.closest('[data-port]'), card = t.closest('.placed-comp'), edge = t.closest('[data-edge]');
    if (port) startConnect(e, +port.dataset.port);
    else if (card) startMove(e, card.dataset.comp ? nodeById(+card.dataset.comp) : state.entry);
    else if (edge && edgeById(+edge.dataset.edge)) select({ kind: 'edge', id: +edge.dataset.edge });
    else startPan(e);
  });
  canvas.addEventListener('click', e => { const b = e.target.closest('[data-expand]'); if (b) onExpand(+b.dataset.expand); });
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
  canvas.addEventListener('dragover', e => e.preventDefault());
  canvas.addEventListener('drop', e => {
    e.preventDefault();
    const type = e.dataTransfer.getData('application/x-component');
    if (!Object.hasOwn(COMP_DEFS, type)) return;
    const p = toPlane(toWorld(e.clientX, e.clientY));
    addComponent(type, p.x - 75, p.y - 45);
  });
  on('graph', render);
  on('theme', render);
  on('resize', dx => { view.x += dx; applyView(); });
  on('view', () => { state.components.forEach(placePort); render(); state.components.length ? fit() : applyView(); });
  on('select', highlight);
  on('tick', () => state.components.forEach(updateCard));
  on('run', () => { svg.classList.toggle('running', state.running); state.components.forEach(updateCard); });
  applyView();
}

// Adiciona no centro da área visível (duplo clique ou Enter na barra lateral).
export function addAtCenter(type) {
  const r = canvas.getBoundingClientRect(), p = toPlane(toWorld(r.left + r.width / 2, r.top + r.height / 2)), k = state.components.length % 6;
  const c = addComponent(type, p.x - 75 + k * 24, p.y - 45 + k * 24);
  select({ kind: 'comp', id: c.id });
}
