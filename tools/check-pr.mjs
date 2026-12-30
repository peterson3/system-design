// Mostra o efeito de uma branch na arquitetura e na performance. Serve para revisar um PR ou rodar no CI.
//   node tools/check-pr.mjs <repo> [--base main] [--head ref] [--fail-on alta|media|baixa|nunca] [--out arquivo.md]
// Sai com 1 se a branch traz problemas novos da gravidade indicada (padrão: alta) e com 2 se não conseguiu analisar.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffMarkdown, failsOn } from '../src/lab/diff.js';
import { createAnalyzer } from '../src/mcp/analyzer.js';
import { compareVersions } from '../src/mcp/compare.js';
import { createReviews } from '../src/mcp/reviews.js';

const args = process.argv.slice(2), KNOWN = ['base', 'head', 'fail-on', 'out', 'env', 'config', 'load', 'rules-time'], opt = {}, rest = [];
const stop = msg => { console.error(msg); process.exit(2); };
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--')) { rest.push(args[i]); continue; }
  const k = args[i].slice(2); if (!KNOWN.includes(k) || args[i + 1] === undefined) stop(`opção inválida: ${args[i]}`);
  opt[k] = args[++i];
}
const severity = opt['fail-on'] || 'alta';
if (rest.length !== 1 || !['alta', 'media', 'baixa', 'nunca'].includes(severity)) stop('uso: node tools/check-pr.mjs <repo> [--base main] [--head ref] [--fail-on alta|media|baixa|nunca] [--out arquivo.md]');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const r = await compareVersions({ analyzer: createAnalyzer(process.env.SYSDESIGN_ANALYZER || path.join(root, 'tools', 'dotnet-analyzer')), reviews: createReviews(), path: rest[0], base: opt.base, head: opt.head, env: opt.env, config: opt.config, loadTests: opt.load, rulesTime: opt['rules-time'] && +opt['rules-time'] });
  const text = `${diffMarkdown(r.diff)}\nBase: ${r.base}. Comparado: ${r.head}.\n`;
  if (opt.out) fs.writeFileSync(opt.out, text); else console.log(text);
  const bad = severity === 'nunca' ? [] : failsOn(r.diff, severity);
  if (bad.length) { console.error(`${bad.length} problema(s) novo(s) de gravidade ${severity} ou maior.`); process.exitCode = 1; }
} catch (e) { stop(`Erro: ${e.message}`); }
