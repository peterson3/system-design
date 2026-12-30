// Instala o agente system-designer, as skills e o servidor MCP no opencode.
//   npm run opencode -- --global            para todos os projetos deste computador
//   npm run opencode -- C:/repos/MeuRepo    só em um projeto
// --force troca arquivos que você tenha editado.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2);
const force = args.includes('--force'), global = args.includes('--global'), dir = args.find(a => !a.startsWith('--'));
const stop = msg => { console.error(msg); process.exit(1); };
if (global === !!dir) stop('uso: npm run opencode -- --global   ou   npm run opencode -- <pasta do projeto>  [--force]');
if (dir && !fs.existsSync(dir)) stop(`Pasta não encontrada: ${dir}`);
const mcp = path.join(root, 'dist', 'mcp.mjs');
if (!fs.existsSync(mcp)) stop('Rode npm run build antes.');

const base = global ? path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode') : path.resolve(dir), files = global ? base : path.join(base, '.opencode');
const from = path.join(root, '.opencode'), list = ['agents/system-designer.md', ...['repo', 'sqlserver', 'modeling', 'review', 'measure', 'fix', 'evaluate'].map(s => `skills/sysdesign-${s}/SKILL.md`)];
for (const f of list) {
  const target = path.join(files, f), text = fs.readFileSync(path.join(from, f), 'utf8');
  const old = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  if (old === text) { console.log(`= ${target}`); continue; }
  if (old !== null && !force) { console.log(`! ${target} foi editado; use --force para trocar`); continue; }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  console.log(`✓ ${target}`);
}

// O formato da V1 também é lido pela V2; só usamos mcp.servers se o arquivo já usa.
const entry = { type: 'local', command: ['node', mcp.replace(/\\/g, '/')] };
const v1 = { ...entry, enabled: true, timeout: 900000 }, v2 = { ...entry, timeout: { execution: 900000 } };
const found = [path.join(base, 'opencode.json'), path.join(base, 'opencode.jsonc'), ...(global ? [] : [path.join(files, 'opencode.json'), path.join(files, 'opencode.jsonc')])].filter(f => fs.existsSync(f));
const file = found[0] || path.join(base, 'opencode.json');
let config = { $schema: 'https://opencode.ai/config.json' };
if (found.length) try { config = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { config = null; }
if (!config) {
  console.log(`\n${file} tem comentários, e eu os perderia ao regravar. Acrescente à mão:\n\n  "mcp": { "sysdesign": ${JSON.stringify(v1)} }\n\nSe ele já usa "mcp.servers":\n\n  "sysdesign": ${JSON.stringify(v2)}`);
} else {
  const native = !!config.mcp?.servers;
  config.mcp ??= {};
  (native ? config.mcp.servers : config.mcp).sysdesign = native ? v2 : v1;
  if (found.length) fs.copyFileSync(file, file + '.bak');
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
  console.log(`✓ ${file}${found.length ? ' (anterior em .bak)' : ''}`);
}
console.log('\nReinicie o opencode e escolha o agente system-designer.');
