// Operações do servidor MCP sobre o design. Sem DOM e sem rede.
import { isOpen, layout } from '../analysis/index.js';
import { CATEGORIES, COMP_DEFS } from '../components/index.js';
import { loadDesign, parseDesign, serialize } from '../design.js';
import { markOrigin } from '../lab/origin.js';
import { run as simulateRun } from '../lab/run.js';
import { LOAD_LIMITS, state } from '../state.js';

const round = v => (Number.isFinite(v) ? (Math.abs(v) >= 1000 ? Math.round(v) : +v.toPrecision(4)) : null);
const fail = msg => { throw new Error(msg); };

// ── Catálogo ──
export const catalog = category => {
  if (category && !CATEGORIES.some(c => c.id === category)) fail(`categoria desconhecida: ${category}. Use ${CATEGORIES.map(c => c.id).join(', ')}`);
  return CATEGORIES.filter(c => !category || c.id === category).map(c => ({ category: c.id, label: c.label, components: Object.values(COMP_DEFS).filter(d => d.cat === c.id).map(d => ({ type: d.type, label: d.label })) }));
};
export function describe(type) {
  const d = COMP_DEFS[type] || fail(`tipo desconhecido: ${type}. Use list_components para ver os tipos`);
  return { type, label: d.label, category: d.cat, params: d.params.map(p => ({ key: p.key, label: p.label, type: p.type || 'number', default: p.def, unit: p.unit || undefined, min: p.min, max: p.max, options: p.options?.map(o => o.v), hint: p.hint })) };
}

// ── Edição ──
function checkConfig(type, config) {
  if (!Object.hasOwn(COMP_DEFS, type)) fail(`tipo desconhecido: ${type}. Use list_components para ver os tipos`);
  const known = COMP_DEFS[type].params.map(p => p.key), bad = Object.keys(config || {}).filter(k => !known.includes(k));
  if (bad.length) fail(`${type} não tem ${bad.join(', ')}. Parâmetros: ${known.join(', ')}`);
}
function checkLoad(load) {
  const bad = Object.keys(load || {}).filter(k => !LOAD_LIMITS[k]);
  if (bad.length) fail(`carga não tem ${bad.join(', ')}. Use ${Object.keys(LOAD_LIMITS).join(', ')}`);
}
// Encontra um nó pelo id, pela chave usada nesta chamada ou pelo nome.
function finder(d, keys) {
  return ref => {
    if (ref === 0 || /^(0|internet)$/i.test(ref)) return 0;
    if (keys.has(String(ref))) return keys.get(String(ref));
    const byId = d.nodes.find(n => String(n.id) === String(ref));
    if (byId) return byId.id;
    const named = d.nodes.filter(n => n.name.toLowerCase() === String(ref).toLowerCase());
    if (named.length > 1) fail(`há ${named.length} componentes chamados "${ref}": use o id (${named.map(n => n.id).join(', ')})`);
    return named[0]?.id ?? fail(`componente não encontrado: ${ref}`);
  };
}
function add(d, keys, list, find) {
  for (const n of list || []) {
    checkConfig(n.type, n.config);
    const id = Math.max(0, ...d.nodes.map(x => x.id)) + 1;
    if (n.key) { if (keys.has(n.key)) fail(`chave repetida: ${n.key}`); keys.set(n.key, id); }
    d.nodes.push({ id, type: n.type, name: n.name || COMP_DEFS[n.type].label, x: n.x, y: n.y, config: n.config || {} });
  }
}
function connect(d, find, list) {
  for (const e of list || []) {
    const from = find(e.from), to = find(e.to);
    if (to === 0) fail('nada pode apontar para a Internet');
    if (from === to) fail(`"${e.from}" não pode apontar para si mesmo`);
    const now = d.edges.find(x => x.from === from && x.to === to), { ratio, traffic, async, why } = e;
    const set = Object.fromEntries(Object.entries({ ratio, traffic, async, why }).filter(([, v]) => v !== undefined));
    now ? Object.assign(now, set) : d.edges.push({ from, to, ...set });
  }
}

export function create({ title, desc, notes, nodes, edges, load }) {
  checkLoad(load);
  const d = { title, desc, notes, load, nodes: [], edges: [], auto: false }, keys = new Map(), find = finder(d, keys);
  add(d, keys, nodes); connect(d, find, edges);
  d.entry = layout(d.nodes, d.edges);
  commit(d);
}

// Aplica tudo ou nada: o design só é trocado depois de validado.
export function change({ add: added, update, remove, connect: links, disconnect, load, title, desc, notes, arrange }) {
  const d = structuredClone(serialize()), keys = new Map(), find = finder(d, keys);
  checkLoad(load);
  for (const u of update || []) {
    const n = d.nodes.find(x => x.id === find(u.node)) || fail('a Internet não tem parâmetros; mude a carga em load');
    checkConfig(n.type, u.config);
    Object.assign(n.config, u.config);
    if (u.name) n.name = u.name;
  }
  const gone = new Set((remove || []).map(find));
  for (const e of disconnect || []) {
    const from = find(e.from), to = find(e.to), i = d.edges.findIndex(x => x.from === from && x.to === to);
    if (i < 0) fail(`não há conexão de "${e.from}" para "${e.to}"`);
    d.edges.splice(i, 1);
  }
  d.nodes = d.nodes.filter(n => !gone.has(n.id));
  d.edges = d.edges.filter(e => !gone.has(e.from) && !gone.has(e.to));
  add(d, keys, added); connect(d, find, links);
  if (added?.length || links?.length || disconnect?.length) d.auto = false;
  Object.assign(d, Object.fromEntries(Object.entries({ title, desc, notes }).filter(([, v]) => v !== undefined)));
  d.load = { ...d.load, ...load };
  if (arrange) d.entry = layout(d.nodes, d.edges); else place(d);
  commit(markOrigin(serialize(), d, 'informado'));
}

// Nó novo sem posição: à direita de quem aponta para ele, na primeira linha livre.
function place(d) {
  for (const n of d.nodes) {
    if (Number.isFinite(n.x) && Number.isFinite(n.y)) continue;
    const from = d.edges.find(e => e.to === n.id), src = from?.from ? d.nodes.find(x => x.id === from.from) : d.entry;
    n.x = (Number.isFinite(src.x) ? src.x : 40) + 230; n.y = Number.isFinite(src.y) ? src.y : 60;
    while (d.nodes.some(o => o !== n && Math.abs(o.x - n.x) < 200 && Math.abs(o.y - n.y) < 120)) n.y += 125;
  }
}
function commit(d) { parseDesign(d); loadDesign(d); }

// ── Leitura ──
const nameOf = id => (id === 0 ? 'Internet' : state.components.find(c => c.id === id).name);
export function overview({ config = true } = {}) {
  const d = serialize();
  return {
    title: d.title, repos: d.repos, calibration: d.calibration, load: d.load,
    nodes: d.nodes.map(n => ({ id: n.id, type: n.type, name: n.name, ...(config ? { config: Object.fromEntries(Object.entries(n.config).filter(([k, v]) => v !== COMP_DEFS[n.type].params.find(p => p.key === k).def)) } : {}), ...(n.source ? { source: n.source } : {}), ...(n.findings?.length ? { findings: n.findings.length } : {}) })),
    edges: d.edges.map(e => ({ from: `${e.from}:${nameOf(e.from)}`, to: `${e.to}:${nameOf(e.to)}`, ratio: e.ratio, ...(e.traffic !== 'all' ? { traffic: e.traffic } : {}), ...(e.async ? { async: true } : {}), ...(e.why ? { why: e.why } : {}) })),
  };
}
export function findings({ severity, node, limit = 40, all = false } = {}) {
  const find = finder(serialize(), new Map()), only = node === undefined ? null : find(node), order = ['alta', 'media', 'baixa', 'info'];
  const seen = new Map();
  for (const c of state.components) for (const f of c.findings || []) {
    if ((only !== null && c.id !== only) || (severity && f.severity !== severity) || (!all && !isOpen(f))) continue;
    const key = `${f.rule}|${f.file}|${f.line}`;
    seen.has(key) ? seen.get(key).nodes.push(c.name) : seen.set(key, { severity: f.severity, rule: f.rule, message: f.message, fix: f.fix, ...(f.review ? { review: f.review } : {}), at: `${f.file}:${f.line}`, nodes: [c.name] });
  }
  const list = [...seen.values()].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { total: list.length, findings: list.slice(0, limit) };
}

// ── Simulação ──
export const resolve = ref => finder(serialize(), new Map())(ref);
export const rounded = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]));
const digits = rounded;
function run(rps, seconds) {
  const r = simulateRun({ nodes: state.components, edges: state.edges }, { ...state.load, rps }, { seconds }), { p99, maxErr } = state.load;
  return {
    rps, ...digits({ throughput: r.throughput, errorPct: r.errorRate, avgMs: r.avg, p99Ms: r.p99, costPerMonthUSD: r.cost, availabilityPct: r.availability }), slo: { p99Ms: p99, maxErrorPct: maxErr, ok: r.ok }, bottleneck: r.bottleneck?.name ?? null,
    rows: r.nodes.map(n => ({ id: n.id, name: n.name, type: n.type, ...digits({ rps: n.rps, load: n.load, latency: n.latency, withDependencies: n.total, errors: n.errors * 100, instances: n.instances }), ...(n.backlog >= 1 ? { backlog: round(n.backlog) } : {}) })),
  };
}
// changes: hipótese testada sem mexer no design.
export function simulate({ rps, seconds = 60, changes, top = 12 } = {}) {
  if (!state.components.length) fail('o canvas está vazio');
  const trim = r => { const active = r.rows.filter(x => x.rps > 0); const { rows, ...rest } = r; return { ...rest, components: active.sort((a, b) => b.load - a.load || b.latency - a.latency).slice(0, top), omitted: Math.max(0, active.length - top) }; };
  const before = run(rps ?? state.load.rps, seconds);
  if (!changes) return trim(before);
  const saved = serialize();
  try { change(changes); const after = run(rps ?? state.load.rps, seconds); return { before: { ...trim(before), components: undefined }, after: trim(after) }; } finally { loadDesign(saved); }
}
