// Roda os testes no navegador, três por vez. Capturas e downloads ficam em uma pasta temporária.
//   npm run test:e2e            todos        npm run test:e2e -- lab view     só alguns
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = import.meta.dirname, asked = process.argv.slice(2), files = fs.readdirSync(dir).filter(f => f.endsWith('.e2e.mjs') && (!asked.length || asked.includes(f.split('.')[0]))), out = process.env.SYSDESIGN_E2E_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'sysdesign-e2e-'));
let failed = 0;
const one = f => new Promise(done => {
  const cwd = path.join(out, f.split('.')[0]); fs.mkdirSync(cwd, { recursive: true });
  const p = spawn(process.execPath, [path.join(dir, f)], { cwd, timeout: 110_000 }); let text = ''; for (const s of [p.stdout, p.stderr]) s.on('data', d => { text += d; });
  p.on('close', code => { if (code !== 0) failed++; console.log(`── ${f}${code === 0 ? '' : ` (falhou: ${code})`}\n${text}`); done(); });
});
await Promise.all([0, 1, 2].map(async () => { while (files.length) await one(files.shift()); }));
console.log(`${failed ? `${failed} arquivo(s) com falha` : 'Tudo certo'}. Capturas em ${out}`);
process.exitCode = failed ? 1 : 0;
