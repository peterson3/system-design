import { PAGE, launch, ok } from './browser.mjs';
const { b, p, errs, act, save } = await launch(1440, 900);
const t = Date.now(); await p.goto(PAGE); ok('carrega', true, Date.now() - t + 'ms');
await act('openLibrary'); ok('Todos: 21 exemplos + 6 repositórios', await p.locator('.lib-card').count() === 27, await p.locator('.lib-card').count());
await p.click('[data-chip*="Repositórios"]'); ok('seção com 6', await p.locator('[data-repo]').count() === 6 && await p.locator('.lib-card').count() === 6); ok('explicação visível', await p.locator('#lib-hint').isVisible());
await p.waitForTimeout(200); await p.screenshot({ path: 'r0-secao.png' });
await p.fill('#lib-search', 'dapper'); ok('busca', await p.locator('[data-repo]').count() >= 1); await p.fill('#lib-search', '');
for (const id of await p.locator('[data-repo]').evaluateAll(l => l.map(e => e.dataset.repo))) {
  await p.click(`[data-repo="${id}"]`); const n = await p.locator('.picker-row').count(); await act('pickerApply'); await p.waitForTimeout(150);
  await p.click('[data-action=toggleRun], #btn-run'); await p.waitForTimeout(900); await p.screenshot({ path: `r-${id}.png` });
  const cards = await p.locator('[data-comp]').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom]; }));
  ok(`${id}: abre e simula sem sobreposição`, n > 0 && cards.length > 2 && !cards.some((a, i) => cards.some((c, j) => j > i && a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3])), `${n} entradas, ${cards.length} componentes`);
  await act('openLibrary');
}
await p.click('[data-chip="Todos"]'); ok('explicação some nos demais', !(await p.locator('#lib-hint').isVisible()));
ok('sem erros no console', !errs.length, errs.join('|')); await b.close();
