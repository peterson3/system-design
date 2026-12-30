import { PAGE, launch, ok } from './browser.mjs';
const { b, p, errs, act, save } = await launch(1440, 880);
const set = async (k, v) => { await act('toggleAppearance'); await p.click(`[data-${k}-option=${v}]`); await p.keyboard.press('Escape'); };
await p.goto(PAGE); ok('começa escuro e 2D', await p.evaluate(() => document.documentElement.dataset.theme + document.documentElement.dataset.view) === 'darkflat');
await act('openLibrary'); await p.click('[data-example=ecommerce]'); await act('toggleSim');
const mid = async (l) => { const r = await l.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
for (const theme of ['dark', 'light']) { await set('theme', theme); for (const view of ['flat', 'top', 'iso']) {
  await set('view', view); await p.waitForTimeout(1200); await p.screenshot({ path: `v-${theme}-${view}.png` });
  if (theme === 'light') {
    const c = p.locator('[data-comp]').nth(3), grab = () => view === 'flat' ? mid(c.locator('.pc-name')) : mid(c.locator('.pc-name'));
    const [x, y] = await grab(); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 60, y + 35, { steps: 6 }); await p.mouse.up();
    const [x2, y2] = await grab(); ok(`${view}: cartão acompanha o cursor`, Math.abs(x2 - x - 60) < 2 && Math.abs(y2 - y - 35) < 2, `${(x2 - x).toFixed(1)}, ${(y2 - y).toFixed(1)}`);
    await p.mouse.move(x2, y2); await p.mouse.down(); await p.mouse.move(x, y, { steps: 4 }); await p.mouse.up();
    await p.mouse.click(x, y); ok(`${view}: clique seleciona`, await p.locator('.placed-comp.selected').count() === 1);
    await act('openExport'); await act('pngPreview'); await p.waitForTimeout(300);
    const src = await p.locator('#png-preview img').getAttribute('src', { timeout: 3000 }).catch(() => null); if (src) (await import('fs')).writeFileSync(`x-${view}.png`, Buffer.from(src.split(',')[1], 'base64')); ok(`${view}: imagem exportada`, !!src); await act('closeExport');
  } } }
await act('toggleSim'); await act('clear'); // montar do zero na isométrica
for (const [t, x, y] of [['apiserver', 350, 300], ['sqlserver', 700, 420]]) { await p.fill('#comp-search', t === 'apiserver' ? 'api server' : 'sql server'); await p.locator(`[data-type=${t}]`).dragTo(p.locator('#canvas'), { targetPosition: { x, y } }); }
const cv = await p.locator('#canvas').boundingBox(), box = await p.locator('[data-comp] .pc-block').nth(1).boundingBox();
ok('iso: solta onde está o cursor', Math.abs(box.x + box.width / 2 - cv.x - 700) < 25 && Math.abs(box.y + box.height / 2 - cv.y - 420) < 45, `${(box.x + box.width / 2 - cv.x).toFixed()}, ${(box.y + box.height / 2 - cv.y).toFixed()}`);
const e0 = await p.locator('[data-edge]').count(); const port = await mid(p.locator('#entry-point .port')), tgt = await mid(p.locator('[data-comp] .pc-name').nth(1));
await p.mouse.move(...port); await p.mouse.down(); await p.mouse.move(...tgt, { steps: 8 }); await p.mouse.up(); ok('iso: conecta arrastando a porta', await p.locator('[data-edge]').count() === e0 + 1);
await p.screenshot({ path: 'v-montado.png' });
await p.reload(); ok('preferências lembradas', await p.evaluate(() => document.documentElement.dataset.theme + document.documentElement.dataset.view) === 'lightiso');
await act('nextView'); ok('botão alterna', (await p.textContent('#btn-view')).includes('2D'));
await act('openLibrary'); await p.waitForTimeout(300); await p.screenshot({ path: 'v-biblioteca.png' }); await p.click('[data-chip*="Repos"]'); await p.click('[data-repo=orders]'); await act('pickerApply'); await act('nextView'); await p.waitForTimeout(300);
await p.click('.finding-item >> nth=0'); await p.waitForTimeout(200); await p.screenshot({ path: 'v-orders-claro.png' }); await act('nextView'); await p.waitForTimeout(200); await act('toggleAppearance'); await p.screenshot({ path: 'v-orders-iso.png' });
ok('sem erros no console', !errs.length, errs.join('|')); await b.close();
