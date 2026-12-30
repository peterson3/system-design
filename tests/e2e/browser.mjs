// Navegador para os testes de ponta a ponta. Usa o Chrome instalado; SYSDESIGN_CHROME aponta para outro.
import fs from 'node:fs';
import { chromium } from 'playwright-core';

export const PROJECT = new URL('../..', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1'), PAGE = new URL('../../dist/index.html', import.meta.url).href;
export const ok = (name, pass, extra = '') => { console.log(pass ? '✓' : '✗ FALHOU', name, extra); if (!pass) process.exitCode = 1; };
export async function launch(width = 1440, height = 850) {
  const b = await chromium.launch(process.env.SYSDESIGN_CHROME ? { executablePath: process.env.SYSDESIGN_CHROME } : { channel: 'chrome' });
  const ctx = await b.newContext({ viewport: { width, height }, acceptDownloads: true }), p = await ctx.newPage(), errs = [];
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  const act = a => p.click(`[data-action="${a}"]:visible`);
  const save = async (sel, name) => { const [d] = await Promise.all([p.waitForEvent('download'), p.click(sel)]); await d.saveAs(name); return fs.statSync(name).size; };
  return { b, ctx, p, errs, act, save };
}
