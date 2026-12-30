// Prepara uma análise para a biblioteca do simulador (src/analysis/repos).
//   node tools/example-repo.mjs <analysis.json> <origem.json> [--top N] [--sem-codigo]
// origem.json: { id, title, desc, url, commit, license, copyright }
// --top N: só as N entradas HTTP com mais problemas graves; --sem-codigo: não leva trechos de código nem SQL.
import fs from 'node:fs';
import { parseAnalysis } from '../src/analysis/index.js';

const [file, originFile, ...flags] = process.argv.slice(2);
if (!file || !originFile) { console.error('uso: node tools/example-repo.mjs <analysis.json> <origem.json> [--top N] [--sem-codigo]'); process.exit(1); }
const raw = JSON.parse(fs.readFileSync(file)), origin = JSON.parse(fs.readFileSync(originFile)), a = parseAnalysis(raw);
delete raw.unreached;
const total = raw.entries.length, top = flags.includes('--top') ? +flags[flags.indexOf('--top') + 1] : 0;
if (top) {
  const reach = e => { const seen = new Set(), stack = [e.node]; while (stack.length) { const id = stack.pop(); if (!seen.has(id)) { seen.add(id); a.out.get(id).forEach(x => stack.push(x.to)); } } return seen; };
  const reads = ids => [...ids].filter(id => ['dbquery', 'httpcall'].includes(a.nodes.get(id).type)).length;
  // só interessa o que chega a banco ou integração e cabe na tela
  const best = a.entries.filter(e => e.kind === 'http').map(e => ({ e, ids: reach(e) })).filter(x => reads(x.ids) > 0 && x.ids.size <= 25).sort((x, y) => y.e.severe - x.e.severe || reads(y.ids) - reads(x.ids)).slice(0, top);
  const ids = new Set(best.flatMap(x => [...x.ids])), kept = new Set(best.map(x => x.e.id));
  raw.entries = raw.entries.filter(e => kept.has(e.id));
  raw.nodes = raw.nodes.filter(n => ids.has(n.id));
  raw.edges = raw.edges.filter(e => ids.has(e.from) && ids.has(e.to));
  raw.notes.unshift(`Recorte: ${kept.size} das ${total} entradas do repositório.`);
}
if (flags.includes('--sem-codigo')) { raw.nodes.forEach(n => { n.detail = null; }); raw.edges.forEach(e => { e.why = null; }); }
raw.notes.unshift(`Fonte: ${origin.url} (${origin.commit}), ${origin.license}, ${origin.copyright}.`);
const target = new URL(`../src/analysis/repos/${origin.id}.json`, import.meta.url);
fs.writeFileSync(target, JSON.stringify({ ...raw, origin: { ...origin, total } }));
console.log(`${origin.id}: ${raw.entries.length} de ${total} entradas, ${Math.round(fs.statSync(target).size / 1024)} KB`);
