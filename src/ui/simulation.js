// Ciclo da simulação: liga o motor ao relógio.
import { reset, step } from '../engine/index.js';
import { emit, on, state } from '../state.js';
import { $, toast } from './dom.js';

const TICK = 500, BURST = 5000;
let interval, burstTimer;

function tick() {
  state.tick++;
  const { load } = state;
  state.result = step({ nodes: state.components, edges: state.edges }, { rps: load.rps * (state.burstMode ? load.burst : 1), readPct: load.readPct, dt: TICK / 1000 });
  emit('tick');
}

function badge(text, cls, dot, status) {
  $('mode-badge').textContent = text; $('mode-badge').className = 'mode-badge ' + cls;
  $('sys-dot').className = 'status-dot ' + dot; $('sys-dot').style.background = dot ? '' : 'var(--text2)';
  $('sys-status').textContent = status;
}

export function startSim() {
  if (state.running) return;
  if (!state.components.length) return toast('Adicione componentes ou abra um exemplo da Biblioteca.');
  reset({ nodes: state.components, edges: state.edges });
  state.running = true; state.tick = 0;
  $('btn-run').textContent = '■ Parar'; $('btn-run').className = 'btn btn-danger';
  badge('Simulando', 'running', 'green', 'Simulação ativa');
  tick();
  interval = setInterval(tick, TICK);
  emit('run');
}

export function stopSim() {
  if (!state.running) return;
  clearInterval(interval); clearTimeout(burstTimer);
  state.running = state.burstMode = false; state.result = null;
  $('btn-run').textContent = '▶ Simular'; $('btn-run').className = 'btn btn-primary';
  badge('Parado', 'stopped', '', 'Sistema parado');
  emit('run');
}

export const toggleSim = () => (state.running ? stopSim() : startSim());

export function triggerBurst() {
  if (!state.running) return toast('Inicie a simulação primeiro.');
  state.burstMode = true;
  badge('⚡ Rajada', 'burst', 'red', `Rajada de ${state.load.burst}×`);
  clearTimeout(burstTimer);
  burstTimer = setTimeout(() => { state.burstMode = false; badge('Simulando', 'running', 'green', 'Simulação ativa'); }, BURST);
}

export function initSimulation() {
  on('graph', () => {
    if (!state.components.length) stopSim();
    else if (state.running) { state.tick--; tick(); }
  });
}
