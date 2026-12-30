// ─── CATÁLOGO DE COMPONENTES ─────────────────────────────────────────────────
// Para criar um componente, adicione um `define(...)` ao arquivo da categoria: a
// barra lateral, o painel e o motor são derivados daqui. Os efeitos possíveis de
// cada parâmetro estão descritos em params.js.
import clients from './clients.js';
import network from './network.js';
import compute from './compute.js';
import dotnet from './dotnet.js';
import cache from './cache.js';
import messaging from './messaging.js';
import relational from './relational.js';
import nosql from './nosql.js';
import storage from './storage.js';
import ai from './ai.js';
import security from './security.js';
import external from './external.js';

export { CATEGORIES } from './categories.js';

export const COMP_DEFS = Object.fromEntries(
  [clients, network, compute, dotnet, cache, messaging, relational, nosql, storage, ai, security, external]
    .flat().map(d => [d.type, d]));

export function defaultConfig(type) {
  return Object.fromEntries(COMP_DEFS[type].params.map(p => [p.key, p.def]));
}

// Aceita só parâmetros conhecidos e valores válidos (exemplos, JSON importado, inputs).
export function sanitizeValue(p, v) {
  if (p.type === 'bool') return !!v;
  if (p.type === 'select') return p.options.some(o => o.v === String(v)) ? String(v) : p.def;
  if (v === '' || v === null || !Number.isFinite(+v)) return p.def;
  return Math.min(p.max ?? Infinity, Math.max(p.min ?? 0, +v));
}
export function makeConfig(type, over = {}) {
  const cfg = defaultConfig(type);
  for (const p of COMP_DEFS[type].params)
    if (Object.hasOwn(over || {}, p.key)) cfg[p.key] = sanitizeValue(p, over[p.key]);
  return cfg;
}
