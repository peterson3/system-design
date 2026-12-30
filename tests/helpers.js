import assert from 'node:assert/strict';
import { makeConfig } from '../src/components/index.js';
import { step } from '../src/engine/index.js';

export const node = (id, type, cfg) => ({ id, type, config: makeConfig(type, cfg) });
let eid = 1;
export const edge = (from, to, o) => ({ id: eid++, from, to, ratio: 100, traffic: 'all', async: false, ...o });
export const run = (m, load, ticks = 40) => { let r; for (let i = 0; i < ticks; i++) r = step(m, load); return r; };
export const near = (a, b, tol = 0.02) => assert(Math.abs(a - b) <= Math.abs(b) * tol + 1e-9, `${a} ≠ ${b}`);
