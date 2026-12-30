// Chama o analisador .NET (tools/dotnet-analyzer) e guarda os resultados em ~/.sysdesign.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = process.env.SYSDESIGN_HOME || path.join(os.homedir(), '.sysdesign');
export const home = (...p) => { const f = path.join(HOME, ...p); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); return f; };
const DOTNET = process.env.SYSDESIGN_DOTNET || 'dotnet';

function exec(args, minutes) {
  return new Promise((resolve, reject) => {
    const p = spawn(DOTNET, args, { cwd: HOME, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' }, timeout: minutes * 60_000 });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
    p.on('error', e => reject(new Error(e.code === 'ENOENT' ? 'o SDK do .NET (dotnet) não foi encontrado no PATH' : e.message)));
    p.on('close', (code, signal) => (code === 0 ? resolve(out) : reject(new Error(signal ? `o analisador passou de ${minutes} minutos` : (err.trim() || out.trim()).split('\n').slice(-8).join('\n')))));
  });
}

let ready;
// Compila uma vez, ou de novo se o código do analisador mudou.
function build(dir) {
  return ready ??= (async () => {
    const dll = path.join(dir, 'bin', 'Release', 'net8.0', 'dotnet-analyzer.dll'), time = f => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0);
    if (!fs.existsSync(dir)) throw new Error(`analisador não encontrado em ${dir}`);
    const newest = Math.max(time(path.join(dir, 'dotnet-analyzer.csproj')), ...fs.readdirSync(path.join(dir, 'src')).map(f => time(path.join(dir, 'src', f))));
    home('x');
    if (time(dll) < newest) await exec(['build', path.join(dir, 'dotnet-analyzer.csproj'), '-c', 'Release', '-v', 'q'], 5);
    return dll;
  })().catch(e => { ready = null; throw e; });
}

export const keyOf = repo => path.basename(repo).replace(/[^\w.-]/g, '_') + '-' + createHash('sha256').update(path.resolve(repo)).digest('hex').slice(0, 8);

export function createAnalyzer(dir) {
  const run = async (args, minutes = 10) => exec([await build(dir), ...args], minutes);
  const statsFile = repo => home('stats', keyOf(repo) + '.csv');
  return {
    async list(root) {
      const out = await run([path.resolve(root), '--list']);
      return out.trim().split('\n').map(l => l.match(/^(.*?)\s+config: (.*?)\s+carga: (.*?)\s*$/)).filter(Boolean)
        .map(([, name, config, load]) => ({ name, path: path.join(path.resolve(root), name), config: config === '—' ? null : config, loadTests: load === '—' ? null : load }));
    },
    async analyze({ path: repo, env = 'prod', config, loadTests, rulesTime = 60, statsFrom = repo, out = home('analyses', keyOf(repo) + '.analysis.json') }) {
      const stats = statsFile(statsFrom);
      const args = [path.resolve(repo), '--env', env, '--rules-time', String(rulesTime), '--out', out];
      if (config) args.push('--config', path.resolve(config));
      if (loadTests) args.push('--load', path.resolve(loadTests));
      if (fs.existsSync(stats)) args.push('--stats', stats);
      await run(args, 10 + rulesTime / 60);
      return { raw: JSON.parse(fs.readFileSync(out, 'utf8')), stats: fs.existsSync(stats) };
    },
    // Junta com o que já foi medido antes; cada tabela vale pela última medição.
    saveStats(repo, tables, scale = 1) {
      const file = statsFile(repo), rows = new Map();
      if (fs.existsSync(file)) for (const l of fs.readFileSync(file, 'utf8').split('\n').slice(1).filter(Boolean)) rows.set(l.split(',')[0].toLowerCase(), l);
      for (const t of tables) {
        const table = clean(t.table), indexes = t.indexes?.map(clean);
        rows.set(table.toLowerCase(), [table, Math.round(t.rows * scale), ...(indexes ? [indexes.join(';')] : [])].join(','));
      }
      fs.writeFileSync(file, ['table,rows,indexes', ...rows.values()].join('\n') + '\n');
      return file;
    },
  };
}
// "[dbo].[Pedidos]" → "Pedidos"
export function clean(name) {
  const c = String(name).split('.').pop().replace(/[[\]"`\s]/g, '');
  if (!c || /[,;]/.test(c)) throw new Error(`nome inválido: ${name}`);
  return c;
}
