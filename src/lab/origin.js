// De onde veio cada valor: medido, lido do código ou da configuração, informado por alguém, ou suposto.
import { COMP_DEFS } from '../components/index.js';

export const ORIGINS = { medido: 'medido', codigo: 'lido do código', informado: 'informado', suposto: 'suposto' };
const WORST = ['suposto', 'informado', 'codigo', 'medido'];
export const worst = list => WORST.find(o => list.includes(o)) ?? 'suposto';
const defOf = (type, key) => COMP_DEFS[type].params.find(p => p.key === key)?.def;

// Só chaves que o tipo tem e origens conhecidas.
export function parseOrigin(raw, type) {
  const keys = new Set(COMP_DEFS[type].params.map(p => p.key));
  return Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([k, v]) => keys.has(k) && Object.hasOwn(ORIGINS, v)));
}

// Origem de um parâmetro. Sem anotação: valor diferente do padrão foi escolha de alguém (ou do analisador); o padrão é suposição.
export function originOf(node, key) {
  if (node.origin?.[key]) return node.origin[key];
  return node.config[key] === defOf(node.type, key) ? 'suposto' : node.source ? 'codigo' : 'informado';
}

// Anota o que o analisador leu e o que ele chutou. rowsKnown: o volume de todas as tabelas da query foi medido.
export function originFromCode(node, { rowsKnown = false, podKnown = false } = {}) {
  const c = node.config || {}, o = {}, set = (k, v) => { if (k in c) o[k] = v; };
  Object.keys(c).forEach(k => { o[k] = 'codigo'; });
  if (node.type === 'dbquery') {
    o.rows = rowsKnown ? 'medido' : 'suposto';
    // o analisador só sabe quantas linhas voltam quando há chave ou Take; o resto é chute
    if (c.returned === c.rows) set('returned', o.rows); else if (c.returned > 1 && [10, 100, Math.max(1, c.rows * 0.01)].includes(c.returned)) set('returned', 'suposto');
  }
  if (c.executions > 1) o.executions = 'suposto';
  if (c.outputCache) o.outputCache = 'suposto';
  for (const k of ['lockMs', 'jitter', 'slowPct', 'errorRate', 'capacity']) set(k, 'suposto');
  if (node.type === 'k8s') for (const k of ['instances', 'maxInstances', 'scaleTarget', 'cpuLimit']) o[k] = podKnown ? 'codigo' : 'suposto';
  return o;
}

// Marca o que mudou entre dois designs com a mesma origem. Conta parâmetros e pesos.
export function markOrigin(before, after, origin) {
  const old = new Map(before.nodes.map(n => [n.id, n])), ratio = new Map(before.edges.map(e => [`${e.from}>${e.to}`, e.ratio]));
  for (const n of after.nodes) {
    const was = old.get(n.id); if (!was) continue;
    const keys = Object.keys(n.config).filter(k => n.config[k] !== was.config[k]);
    if (keys.length) n.origin = { ...n.origin, ...Object.fromEntries(keys.map(k => [k, origin])) };
  }
  for (const e of after.edges) { const r = ratio.get(`${e.from}>${e.to}`); if (r !== undefined && r !== e.ratio) e.origin = origin; }
  return after;
}

// Peso de um caminho: um if vale 50% e um acerto de cache vale 80% até alguém medir.
export const edgeOrigin = (edge, from) => edge.origin || (edge.ratio === 100 ? 'codigo' : from?.source || edge.why ? 'suposto' : 'informado');

// Latência própria de um componente: vale a origem mais fraca entre os valores que a formam.
export function latencyOrigin(node) {
  const c = node.config, of = k => originOf(node, k);
  if (c.calib !== 1 && of('calib') === 'medido') return 'medido';
  // volume real melhora a estimativa, mas só o tempo do banco é medição: sem ele, no máximo "lido do código"
  if (node.type === 'dbquery') return c.dbMs > 0 ? of('dbMs') : worst(['codigo', of('rows'), ...(c.returned > 1 ? [of('returned')] : []), ...(c.executions > 1 ? [of('executions')] : [])]);
  if (['endpoint', 'usecase', 'httpcall'].includes(node.type)) return c.lock && c.lock !== 'none' ? of('lockMs') : node.source ? 'codigo' : of('latency');
  return of('latency');
}
