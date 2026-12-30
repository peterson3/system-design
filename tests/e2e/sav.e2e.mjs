import { PAGE, launch, ok } from './browser.mjs';
const { b, p, errs, act, save } = await launch(1440, 850);
import fs from 'fs';
await p.goto(PAGE);
await act('openLibrary'); await p.click('[data-example="ecommerce"]');
// salvar, recarregar, abrir, JSON, desfazer
await act('openLibrary'); await p.fill('#save-name', 'Meu teste'); await act('saveDesign'); await save('[data-action=exportJSON]:visible', 'd.json');
await p.reload(); await act('openLibrary'); await p.click('[data-chip="Meus designs"]'); await p.click('[data-saved]'); ok('salvo reabre', await p.locator('[data-comp]').count() === 12);
await act('clear'); ok('limpar', await p.locator('[data-comp]').count() === 0); await p.click('#toast-action'); ok('desfazer', await p.locator('[data-comp]').count() === 12);
await act('clear'); await act('openLibrary'); await p.setInputFiles('#import-file', 'd.json'); await p.waitForTimeout(300); ok('importar JSON', await p.locator('[data-comp]').count() === 12);
fs.writeFileSync('bad.json', '{"nodes":[{"id":1,"type":"__proto__"}]}'); await act('openLibrary'); await p.setInputFiles('#import-file', 'bad.json'); await p.waitForTimeout(300); ok('JSON inválido recusado', await p.locator('[data-comp]').count() === 12, await p.textContent('#toast-text'));
ok('sem erros no console', !errs.length, errs.join(' | '));
await b.close();
