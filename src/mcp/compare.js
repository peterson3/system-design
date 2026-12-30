// Compara o repositório com outra versão do git. Trabalha em cópias temporárias: não troca de branch nem altera nada.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { compareAnalyses } from '../lab/diff.js';

const exec = promisify(execFile), SKIP = new Set(['bin', 'obj', 'node_modules', '.git', '.vs', 'packages']);
const git = async (repo, ...args) => { try { return (await exec('git', ['-C', repo, ...args], { maxBuffer: 1 << 28 })).stdout; } catch (e) { throw new Error(e.code === 'ENOENT' ? 'o git não foi encontrado no PATH' : (e.stderr || e.message).trim().split('\n')[0]); } };
async function commit(repo, ref) {
  if (String(ref).startsWith('-')) throw new Error(`referência inválida: ${ref}`);
  return (await git(repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).catch(() => { throw new Error(`o git não conhece "${ref}". Rode git fetch ou informe outra base`); })).trim();
}
async function exportCommit(repo, sha, dir) {
  const tar = dir + '.tar';
  await git(repo, 'archive', '--format=tar', '-o', tar, sha);
  await exec('tar', ['-xf', path.basename(tar), '-C', path.basename(dir)], { cwd: path.dirname(dir) });
}
// Arquivos como estão no disco, com as mudanças ainda não commitadas; ignora o que o .gitignore ignora.
async function exportWorking(repo, dir) {
  for (const f of new Set((await git(repo, 'ls-files', '-z', '-co', '--exclude-standard')).split('\0').filter(Boolean))) {
    const from = path.join(repo, f);
    if (!fs.existsSync(from) || !fs.lstatSync(from).isFile()) continue;
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(from, path.join(dir, f));
  }
}
// As duas cópias usam as mesmas bibliotecas; senão, a diferença viria do build e não do código.
function shareBuild(repo, dirs, rel = '') {
  for (const e of fs.readdirSync(path.join(repo, rel), { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const sub = path.join(rel, e.name), assets = path.join(sub, 'project.assets.json');
    if (e.name === 'obj' && fs.existsSync(path.join(repo, assets))) for (const d of dirs) { if (fs.existsSync(path.join(d, rel))) { fs.mkdirSync(path.join(d, sub), { recursive: true }); fs.copyFileSync(path.join(repo, assets), path.join(d, assets)); } }
    if (!SKIP.has(e.name)) shareBuild(repo, dirs, sub);
  }
}

export async function compareVersions({ analyzer, reviews, path: given, base = 'main', head, env, config, loadTests, rulesTime }) {
  const repo = path.resolve(given), name = path.basename(repo);
  if (!fs.existsSync(repo)) throw new Error(`pasta não encontrada: ${repo}`);
  const target = await commit(repo, base), tip = await commit(repo, head || 'HEAD');
  // o que mudou na branch, sem contar o que a base recebeu depois
  const from = (await git(repo, 'merge-base', target, tip).catch(() => target)).trim();
  const pair = (await analyzer.list(path.dirname(repo)).catch(() => [])).find(r => r.name === name), sibling = n => (n ? path.join(path.dirname(repo), n) : undefined);
  const options = { env, rulesTime, config: config || sibling(pair?.config), loadTests: loadTests || sibling(pair?.loadTests), statsFrom: repo };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sysdesign-diff-'));
  try {
    const dirs = ['antes', 'depois'].map(s => path.join(tmp, s, name)); dirs.forEach(d => fs.mkdirSync(d, { recursive: true }));
    await exportCommit(repo, from, dirs[0]);
    if (head) await exportCommit(repo, tip, dirs[1]); else await exportWorking(repo, dirs[1]);
    shareBuild(repo, dirs);
    const raws = [];
    for (const [i, d] of dirs.entries()) { const { raw } = await analyzer.analyze({ ...options, path: d, out: path.join(tmp, `${i}.json`) }); raws.push(reviews ? reviews.annotate(repo, raw, d) : raw); }
    return { base: `${base} (${from.slice(0, 8)})`, head: head ? `${head} (${tip.slice(0, 8)})` : 'arquivos atuais', before: raws[0], after: raws[1], diff: compareAnalyses(raws[0], raws[1]) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
