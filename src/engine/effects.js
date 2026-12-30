import { COMP_DEFS } from '../components/index.js';

const MULT = ['cap', 'capR', 'capW', 'lat', 'latR', 'latW', 'cost', 'n', 'red', 'passR', 'passW', 'tail', 'concX'];
const ADD  = ['addLat', 'addLatW', 'addCost', 'perM', 'err', 'coldCut'];
const MIN  = ['capMax', 'capRMax', 'capWMax', 'conc', 'limit', 'maxDepth', 'timeout'];
const SET  = ['retries', 'breaker', 'parallel', 'coldPct', 'coldMs', 'down', 'hit', 'block', 'emit', 'work', 'jitter', 'repeat', 'calib', 'onFail', 'maxRetries', 'retryDelay', 'dlq', 'duplicates', 'idempotent', 'publishFail', 'outbox'];

function paramFx(p, cfg) {
  const v = cfg[p.key];
  if (p.fx) return p.fx(v, cfg) || {};
  if (p.type === 'select') return p.options.find(o => o.v === v)?.fx || {};
  if (p.type === 'bool') return (v ? p.on : p.off) || {};
  return {};
}

// Consolida todos os parâmetros do componente em capacidade, latência, custo etc.
export function effective(node, instancesNow) {
  const cfg = instancesNow === undefined ? node.config : { ...node.config, instances: instancesNow };
  const e = { retries: 0, coldPct: 0, coldMs: 0, block: 0, hit: 0, work: 1, jitter: 0, repeat: 1, calib: 1 };
  MULT.forEach(k => e[k] = 1); ADD.forEach(k => e[k] = 0); MIN.forEach(k => e[k] = Infinity);
  for (const p of COMP_DEFS[node.type].params) {
    const fx = paramFx(p, cfg);
    for (const k in fx) {
      if (MULT.includes(k)) e[k] *= fx[k];
      else if (ADD.includes(k)) e[k] += fx[k];
      else if (MIN.includes(k)) e[k] = Math.min(e[k], fx[k]);
      else if (SET.includes(k)) e[k] = fx[k];
    }
  }
  const pass = 1 - e.block / 100;
  e.passR *= pass; e.passW *= pass;
  e.latRead  = Math.max(0, (cfg.latency * e.lat * e.latR + e.addLat) * e.calib);
  e.latWrite = Math.max(0, (cfg.latency * e.lat * e.latW + e.addLat + e.addLatW) * e.calib);
  const byConc = l => l > 0 ? e.conc * e.concX * 1000 / l : Infinity;
  const perNode = Math.min(cfg.capacity * e.cap, e.capMax);
  e.capRead  = Math.max(1e-6, Math.min(Math.min(perNode, byConc(e.latRead))  * e.capR * e.n, e.capRMax));
  e.capWrite = Math.max(1e-6, Math.min(Math.min(perNode, byConc(e.latWrite)) * e.capW * e.n, e.capWMax));
  e.tailX = Math.max(1, cfg.tail * e.tail);
  e.fixedCost = cfg.cost * e.cost * e.n + e.addCost;
  e.avail = e.down ? 0 : 1 - (1 - cfg.availability / 100) ** Math.min(e.red, 8);
  e.coldPct = Math.max(0, e.coldPct - e.coldCut);
  if (e.down) e.capRead = e.capWrite = 1e-6;
  return e;
}
