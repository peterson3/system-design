import { PAGE, launch, ok } from './browser.mjs';
const { b, p, errs, act, save } = await launch(1440, 850);
import fs from 'fs';
await p.goto(PAGE);
await act('openLibrary'); await p.click('[data-example="ecommerce"]'); await p.click('#btn-run'); await act('burst'); await p.waitForTimeout(2500); await p.screenshot({ path: '3-rajada.png' });
ok('bolinhas ≤ 160', await p.locator('.req-ball').count() <= 160, await p.locator('.req-ball').count());
// exportações
await act('openExport'); await act('pngPreview'); ok('png', await save('[data-action=pngDownload]', 'd.png') > 10000);
await p.click('[data-tab=manim]'); await act('manimGenerate'); ok('manim', await save('[data-action=manimDownload]', 'scene.py') > 3000);
await p.click('[data-tab=gif]'); await p.selectOption('#gif-duration', '3'); await p.selectOption('#gif-fps', '8'); await act('gifRecord');
await p.waitForSelector('#btn-gif-dl:enabled', { timeout: 60000 }); ok('gif', await save('#btn-gif-dl', 'd.gif') > 10000);
await act('closeExport');
ok('sem erros no console', !errs.length, errs.join(' | '));
await b.close();
