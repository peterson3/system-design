import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analysisToDesign, defaultSelection, parseAnalysis } from '../src/analysis/index.js';
import { parseDesign } from '../src/design.js';
import { run } from './helpers.js';

const dir = new URL('../src/analysis/repos/', import.meta.url), licenses = fs.readFileSync(new URL('LICENSES.md', dir), 'utf8');
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) test(`repositório ${file}`, () => {
  const raw = JSON.parse(fs.readFileSync(new URL(file, dir))), a = parseAnalysis(raw);
  assert.equal(`${raw.origin.id}.json`, file);
  for (const k of ['title', 'desc', 'url', 'commit', 'license', 'copyright']) assert(raw.origin[k], k);
  assert(licenses.includes(raw.origin.url) && licenses.includes(raw.origin.copyright), 'crédito em LICENSES.md');
  const first = analysisToDesign(a, defaultSelection(a)); // o que aparece ao abrir precisa mostrar queries
  assert(first.nodes.filter(n => n.type === 'dbquery').length >= 3, 'pré-seleção sem queries');
  for (const sel of [defaultSelection(a), ...a.entries.map(e => new Map([[e.id, 1]]))]) {
    const m = parseDesign(analysisToDesign(a, sel)); m.edges.forEach((e, i) => { e.id = i; });
    assert(run(m, { rps: 20 }, 3).avg >= 0);
  }
});
