// Livros em PDF: subir, procurar, avaliar o design e um use case, na página solta e na ligada ao agente.
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BOOK, makePdf } from '../pdf.js';
import { PAGE, PROJECT, launch, ok } from './browser.mjs';
fs.writeFileSync('patterns.pdf', makePdf(BOOK)); fs.writeFileSync('scan.pdf', makePdf([[], []]));
const { b, p, errs, act } = await launch(1440, 900), body = () => p.textContent('#report-body'), shot = n => p.screenshot({ path: `${n}.png` }), close = () => p.click('#report-overlay .export-close'), books = async () => { await act('toggleAppearance'); await p.click('#appearance [data-action=showBooks]'); await p.waitForSelector('#book-files'); };
await p.goto(PAGE); await act('openLibrary'); await p.click('[data-chip*="Repos"]'); await p.click('[data-repo=orders]'); await act('pickerAll'); await act('pickerApply'); await p.waitForTimeout(400);
await books(); await p.setInputFiles('#book-files', ['patterns.pdf', 'scan.pdf']); await p.waitForSelector('[data-remove]'); await p.waitForSelector('#book-status .warn-note');
ok('um entra, o digitalizado é recusado', await p.locator('[data-remove]').count() === 1 && /só imagens/.test(await body())); await p.fill('[name=q]', 'disjuntor'); await p.keyboard.press('Enter'); await p.waitForSelector('.quote'); ok('procura', /pág\. 2/.test(await p.textContent('#book-results')) && await p.locator('#book-results mark').count() > 0); await shot('livros');
await p.click('#report-actions [data-action=showEvaluation]'); await p.waitForSelector('#eval-scope'); ok('avalia com citação', /patterns, pág\. 2/.test(await body())); await shot('avaliacao'); const all = await body();
await p.selectOption('#eval-scope', { label: 'GetOrderHandler (Use Case / Handler)' }); await p.waitForFunction(() => /^GetOrderHandler/.test(document.getElementById('report-sub').textContent)); ok('avalia o use case', (await body()) !== all); await shot('avaliacao-usecase'); await close();
await p.reload(); await books(); ok('livro continua depois de recarregar', await p.locator('[data-remove]').count() === 1); await p.click('[data-remove]'); await p.waitForFunction(() => !document.querySelector('[data-remove]')); ok('remove', true); await p.click('#toast-action'); await p.waitForSelector('[data-remove]'); ok('desfaz a remoção', true); await close();

const home = path.resolve('casa'); fs.rmSync(home, { recursive: true, force: true });
const c = new Client({ name: 't', version: '1' }); await c.connect(new StdioClientTransport({ command: 'node', args: [path.join(PROJECT, 'dist/mcp.mjs')], env: { ...process.env, SYSDESIGN_HOME: home, SYSDESIGN_NO_BROWSER: '1' }, stderr: 'inherit' }));
const call = async (name, a = {}) => { const r = await c.callTool({ name, arguments: a }), t = r.content[0].text; return r.isError ? { error: t } : JSON.parse(t); };
await call('open_example', { id: 'services-rabbitmq' }); const open = await call('open_canvas'), url = open.url || JSON.stringify(open).match(/http:\/\/127[^"\s]+/)[0];
await p.goto('about:blank'); await p.goto(url); await p.waitForSelector('.placed-comp[data-comp]'); await books(); await p.setInputFiles('#book-files', 'patterns.pdf'); await p.waitForSelector('[data-remove]'); ok('subiu na página, o agente vê', (await call('list_books')).books.length === 1);
const e = await call('evaluate_design'); ok('agente avalia', e.topics.length > 0 && /referência/.test(e.note), JSON.stringify(e.dimensions)); ok('agente procura', (await call('search_books', { query: 'outbox' })).passages[0].page === 1);
await p.click('[data-remove]'); await p.waitForFunction(() => !document.querySelector('[data-remove]')); ok('removido nos dois', (await call('list_books')).books.length === 0); await call('add_book', { path: path.resolve('patterns.pdf'), title: 'Padrões' }); await close(); await books(); ok('agente adiciona, a página vê', /Padrões/.test(await body()));
const origin = new URL(url).origin; ok('sem token não lê', (await fetch(`${origin}/api/books`)).status === 401); await c.close();
ok('sem erros na página', !errs.length, errs.join(' | ')); await b.close();
