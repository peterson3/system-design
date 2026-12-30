// Operações sobre o design (componentes, conexões, salvar/abrir). Sem DOM.
import { SEVERITIES, VERDICTS } from './analysis/index.js';
import { COMP_DEFS, makeConfig } from './components/index.js';
import { topo, wouldCycle } from './engine/index.js';
import { parseDay } from './lab/day.js';
import { ORIGINS, parseOrigin } from './lab/origin.js';
import { MAX_SCENARIOS } from './lab/versus.js';
import { DEFAULT_LOAD, compById, emit, setLoad, state } from './state.js';

const clampRatio = v => Math.min(1e6, Math.max(0, Number.isFinite(+v) ? +v : 100));
const makeEdge = (from, to, o = {}) => ({
  id: state.nextId++, from, to, ratio: clampRatio(o.ratio ?? 100),
  traffic: ['read', 'write'].includes(o.traffic) ? o.traffic : 'all', async: !!o.async, why: String(o.why || '').slice(0, 120), backlog: 0, ...(Object.hasOwn(ORIGINS, o.origin ?? '') ? { origin: o.origin } : {}),
});

// Encadeia os componentes da esquerda para a direita.
export function autoConnect() {
  if (!state.auto) return;
  const chain = [state.entry, ...[...state.components].sort((a, b) => a.x - b.x)];
  const same = state.edges.length === chain.length - 1 && state.edges.every((e, i) => e.from === chain[i].id && e.to === chain[i + 1].id);
  if (!same) state.edges = chain.slice(1).map((c, i) => makeEdge(chain[i].id, c.id));
}

export function addComponent(type, x, y) {
  const comp = { id: state.nextId++, type, name: COMP_DEFS[type].label, x, y, config: makeConfig(type) };
  state.components.push(comp);
  autoConnect();
  emit('graph');
  return comp;
}

export function removeComponent(id) {
  state.components = state.components.filter(c => c.id !== id);
  state.collapsed = state.collapsed.filter(c => c !== id);
  state.edges = state.edges.filter(e => e.from !== id && e.to !== id);
  autoConnect();
  select(null);
  emit('graph');
}

// Retorna uma mensagem de erro, ou null se conectou.
export function connect(from, to) {
  if (from === to || to === 0) return null;
  if (state.edges.some(e => e.from === from && e.to === to)) return 'Esses componentes já estão conectados.';
  if (wouldCycle(state.edges, from, to)) return 'Essa conexão criaria um ciclo.';
  setAuto(false);
  const edge = makeEdge(from, to);
  state.edges.push(edge);
  emit('graph');
  select({ kind: 'edge', id: edge.id });
  return null;
}

export function removeEdge(id) {
  setAuto(false);
  state.edges = state.edges.filter(e => e.id !== id);
  select(null);
  emit('graph');
}

export function setAuto(on) {
  state.auto = on;
  autoConnect();
  emit('graph');
}

export function select(sel) {
  state.selected = sel;
  emit('select');
}

export function serialize() {
  const { title, desc, notes, tries, repos, calibration, collapsed, day, scenarios, decisions, auto, load, entry } = state;
  return {
    version: 1, title, desc, notes, tries, ...(repos.length ? { repos } : {}), ...(calibration ? { calibration } : {}), ...(collapsed.length ? { collapsed } : {}), ...(day ? { day } : {}), ...(scenarios.length ? { scenarios } : {}), ...(decisions.length ? { decisions } : {}), auto, load: { ...load }, entry: { x: entry.x, y: entry.y },
    nodes: state.components.map(({ id, type, name, x, y, config, findings, source, detail, repo, tables, steps, change, origin }) => ({ id, type, name, x, y, config: { ...config }, ...(findings?.length || source ? { findings, source, detail } : {}), ...(repo ? { repo } : {}), ...(tables?.length ? { tables } : {}), ...(steps?.length ? { steps } : {}), ...(change ? { change } : {}), ...(origin && Object.keys(origin).length ? { origin } : {}) })),
    edges: state.edges.map(({ from, to, ratio, traffic, async, why, origin }) => ({ from, to, ratio, traffic, async, why, ...(origin ? { origin } : {}) })),
  };
}

const parseFindings = list => (Array.isArray(list) ? list : []).map(f => ({
  rule: String(f?.rule || ''), severity: SEVERITIES.includes(f?.severity) ? f.severity : 'baixa', message: String(f?.message || ''), fix: String(f?.fix || ''), file: String(f?.file || ''), line: +f?.line || 0, tool: String(f?.tool || ''), link: /^https:\/\//.test(f?.link) ? f.link : '',
  ...(VERDICTS.includes(f?.review?.verdict) ? { review: { verdict: f.review.verdict, reason: String(f.review.reason || '').slice(0, 1000), by: f.review.by === 'ia' ? 'ia' : 'pessoa' } } : {}),
}));

// Repositórios de origem. config/loadTests: null = não existe; undefined = a análise é antiga e não diz.
function parseRepo(r) {
  if (!r || typeof r !== 'object' || !r.name) return null;
  const count = v => Math.max(0, Math.round(+v) || 0), text = v => String(v || '').slice(0, 120);
  const part = (p, keys) => (p ? { name: text(p.name), ...Object.fromEntries(keys.map(k => [k, count(p[k])])) } : p === null ? null : undefined);
  return { name: text(r.name), env: text(r.env), rps: +r.rps || null, config: part(r.config, ['files']), loadTests: part(r.loadTests, ['scripts', 'endpoints']) };
}

// Gravações de cada use case, em ordem (mapa de locks). `node` é o id do use case chamado.
const parseSteps = list => (Array.isArray(list) ? list : []).slice(0, 300).map(s => ({
  kind: ['save', 'sql', 'lock', 'call'].includes(s?.kind) ? s.kind : 'sql', tx: Math.max(0, Math.round(+s?.tx) || 0), loop: !!s?.loop, scan: !!s?.scan, at: String(s?.at || '').slice(0, 300),
  ...(s?.kind === 'call' ? { node: +s.node || 0 } : {}), uses: (Array.isArray(s?.uses) ? s.uses : []).filter(u => u?.table).slice(0, 50).map(u => ({ table: String(u.table).slice(0, 120), op: ['insert', 'update', 'delete', 'lock'].includes(u.op) ? u.op : 'update' })),
}));

const parseDecisions = list => (Array.isArray(list) ? list : []).filter(d => String(d?.title || '').trim()).slice(0, 100).map(d => ({ title: String(d.title).trim().slice(0, 160), why: String(d.why || '').slice(0, 2000), date: String(d.date || '').slice(0, 20) }));
// Um cenário é um design completo, sem outros cenários dentro. Os inválidos são ignorados.
const parseScenarios = list => (Array.isArray(list) ? list : []).slice(0, MAX_SCENARIOS).flatMap(s => {
  try { const { scenarios, decisions, ...d } = parseDesign({ ...s.design, scenarios: undefined }); return String(s.name || '').trim() ? [{ name: String(s.name).trim().slice(0, 60), design: { version: 1, ...d, load: { ...DEFAULT_LOAD, ...d.load } } }] : []; } catch { return []; }
});

const parseCalibration = c => (c && Number.isFinite(+c.gapPct) ? { source: String(c.source || '').slice(0, 40), date: String(c.date || '').slice(0, 40), gapPct: +c.gapPct } : null);

// Valida e normaliza um design vindo de arquivo ou do localStorage. Lança erro se for inválido.
export function parseDesign(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.nodes)) throw new Error('o arquivo não contém um design');
  const coord = v => (Number.isFinite(+v) ? +v : 0);
  const texts = v => (Array.isArray(v) ? v.map(String) : []);
  const ids = new Set([0]);
  const nodes = d.nodes.map(n => {
    if (!Object.hasOwn(COMP_DEFS, n?.type)) throw new Error(`componente desconhecido: ${n?.type}`);
    if (!Number.isInteger(n.id) || n.id < 1 || ids.has(n.id)) throw new Error('id de componente inválido ou repetido');
    ids.add(n.id);
    return { id: n.id, type: n.type, name: String(n.name || COMP_DEFS[n.type].label).slice(0, 60), x: coord(n.x), y: coord(n.y), config: makeConfig(n.type, n.config), findings: parseFindings(n.findings), source: String(n.source || ''), detail: String(n.detail || '').slice(0, 4000), repo: String(n.repo || '').slice(0, 120), tables: texts(n.tables), steps: parseSteps(n.steps), change: ['novo', 'mudou'].includes(n.change) ? n.change : '', origin: parseOrigin(n.origin, n.type) };
  });
  const edges = (Array.isArray(d.edges) ? d.edges : []).filter(e => ids.has(e?.from) && ids.has(e?.to) && e.to !== 0).map(e => { const { id, backlog, ...rest } = makeEdge(e.from, e.to, e); return rest; });
  if (!topo(nodes, edges)) throw new Error('as conexões formam um ciclo');
  return {
    title: String(d.title || ''), desc: String(d.desc || ''), notes: texts(d.notes), tries: texts(d.tries), repos: (Array.isArray(d.repos) ? d.repos : [d.repo]).map(parseRepo).filter(Boolean), calibration: parseCalibration(d.calibration), collapsed: (Array.isArray(d.collapsed) ? d.collapsed : []).filter(id => id && ids.has(id)), day: parseDay(d.day, ids), scenarios: parseScenarios(d.scenarios), decisions: parseDecisions(d.decisions), auto: !!d.auto,
    load: d.load || {}, entry: { x: coord(d.entry?.x ?? 40), y: coord(d.entry?.y ?? 260) }, nodes, edges,
  };
}

export function loadDesign(raw) {
  const d = parseDesign(raw);
  state.nextId = Math.max(0, ...d.nodes.map(n => n.id)) + 1;
  Object.assign(state, { title: d.title, desc: d.desc, notes: d.notes, tries: d.tries, repos: d.repos, calibration: d.calibration, collapsed: d.collapsed, day: d.day, scenarios: d.scenarios, decisions: d.decisions, auto: d.auto, components: d.nodes });
  Object.assign(state.entry, d.entry);
  state.edges = d.edges.map(e => makeEdge(e.from, e.to, e));
  autoConnect();
  setLoad({ ...DEFAULT_LOAD, ...d.load });
  select(null);
  emit('graph');
}

// O mesmo trecho aparece em vários componentes: a decisão vale para todos. review nulo desfaz.
export function reviewFinding({ rule, file, line, repo = '' }, review) {
  let n = 0;
  for (const c of state.components) if ((c.repo || '') === repo) for (const f of c.findings || []) if (f.rule === rule && f.file === file && f.line === line) { if (review) f.review = { reason: '', ...review }; else delete f.review; n++; }
  if (n) emit('graph');
  return n;
}

export const emptyDesign = () => ({ nodes: [], edges: [], auto: true, load: { ...state.load } });
export const renameComponent = (id, name) => { compById(id).name = name.trim().slice(0, 60) || COMP_DEFS[compById(id).type].label; emit('graph'); };
