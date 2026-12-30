// Decisões sobre os achados, guardadas em ~/.sysdesign/reviews. Cada uma vale para o trecho de código:
// se ele mudar de linha, a decisão continua; se for editado, ela expira.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { home, keyOf } from './analyzer.js';

const BEFORE = 4, AFTER = 12;
export function readSource(root, file) {
  const base = fs.realpathSync(path.resolve(root)), full = path.resolve(base, file);
  try { return fs.realpathSync(full).startsWith(base + path.sep) ? fs.readFileSync(full, 'utf8').split(/\r?\n/) : null; } catch { return null; }
}
// Trecho para quem revisa, sem o conteúdo de senhas e tokens que estejam no código.
export function snippet(root, { file, line }, around = 14) {
  const lines = /\.cs$/i.test(file) && line > 0 && readSource(root, file);
  if (!lines) return null;
  const from = Math.max(0, line - 1 - around);
  return lines.slice(from, line + around).map((l, i) => `${from + i + 1}${from + i + 1 === line ? '>' : ' '} ${l}`).join('\n').slice(0, 5000)
    .replace(/((?:password|pwd|senha|secret|token|api_?key|accountkey)\w*"?\s*[=:,]\s*"?)[^;"\s,)]+/gi, '$1***');
}

export function createReviews() {
  const fileOf = repo => home('reviews', keyOf(repo) + '.json');
  const read = repo => { try { return JSON.parse(fs.readFileSync(fileOf(repo), 'utf8')); } catch { return {}; } };
  const write = (repo, all) => fs.writeFileSync(fileOf(repo), JSON.stringify(all, null, 1), { mode: 0o600 });
  // root: onde o código está agora (na comparação de versões é uma cópia temporária)
  function keyer(root) {
    const cache = new Map();
    return f => {
      if (!cache.has(f.file)) cache.set(f.file, readSource(root, f.file));
      const lines = cache.get(f.file), code = lines ? lines.slice(Math.max(0, f.line - 1 - BEFORE), f.line + AFTER).map(l => l.trim()).filter(Boolean).join('\n') : `linha ${f.line}`;
      return `${f.rule}|${f.file}|${createHash('sha256').update(code).digest('hex').slice(0, 16)}`;
    };
  }
  return {
    // Anota os achados de uma análise com as decisões ainda válidas.
    annotate(repo, raw, root = repo) {
      const all = read(repo), key = Object.keys(all).length ? keyer(root) : null;
      for (const n of raw.nodes || []) for (const f of n.findings || []) { delete f.review; if (key) { const r = all[key(f)]; if (r) f.review = { verdict: r.verdict, reason: r.reason, by: r.by }; } }
      return raw;
    },
    // items: [{ rule, file, line, review }]; review nulo desfaz a decisão
    save(repo, items) {
      const all = read(repo), key = keyer(repo);
      for (const { review, ...f } of items) if (review) all[key(f)] = { ...review, date: new Date().toISOString() }; else delete all[key(f)];
      write(repo, all);
    },
  };
}
