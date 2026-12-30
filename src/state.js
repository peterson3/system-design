// Estado compartilhado e barramento de eventos entre os módulos de interface.
export const DEFAULT_LOAD = { rps: 100, users: 1000, perUser: 20, burst: 5, readPct: 80, p99: 200, maxErr: 0.1, slo: 99.95 };
export const LOAD_LIMITS = {
  rps: [1, 1e6], users: [1, 1e10], perUser: [1, 1e6], burst: [1, 100], readPct: [0, 100], p99: [1, 1e7], maxErr: [0, 100], slo: [0, 100],
};

export const state = {
  running: false,
  burstMode: false,
  auto: true,           // liga os componentes em sequência enquanto o usuário não cria conexões
  load: { ...DEFAULT_LOAD },
  title: '', desc: '', notes: [], tries: [],
  repos: [],            // [{ name, env, rps, config, loadTests }] quando o design veio de repositórios
  calibration: null,    // { source, date, gapPct } quando foi ajustado a medições
  collapsed: [],        // ids dos componentes recolhidos
  scenarios: [],        // [{ name, design }] para comparar lado a lado; a lista é trocada, nunca alterada
  decisions: [],        // [{ title, why, date }] vão para o documento de arquitetura
  day: null,            // agenda dos jobs e curva de tráfego (src/lab/day.js)
  entry: { id: 0, x: 40, y: 260, el: null },
  components: [],       // { id, type, name, x, y, config, el, rt, metrics }
  edges: [],            // { id, from, to, ratio, traffic, async }
  selected: null,       // { kind: 'comp' | 'edge', id }
  nextId: 1,
  tick: 0,
  result: null,         // último resultado do motor
};

export const compById = id => state.components.find(c => c.id === id);
export const nodeById = id => (id === 0 ? state.entry : compById(id));
export const edgeById = id => state.edges.find(e => e.id === id);

export function setLoad(values) {
  for (const [k, v] of Object.entries(values || {})) {
    if (!LOAD_LIMITS[k] || v === '' || !Number.isFinite(+v)) continue;
    const [min, max] = LOAD_LIMITS[k];
    state.load[k] = Math.min(max, Math.max(min, +v));
  }
  emit('load');
}

// Eventos: 'graph' (estrutura), 'moved', 'select', 'load', 'tick', 'run'
const handlers = {};
export const on = (name, fn) => (handlers[name] ||= []).push(fn);
export const emit = (name, data) => (handlers[name] || []).forEach(fn => fn(data));
