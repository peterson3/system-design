// Janelas dos livros de referência e da avaliação baseada neles.
import { evaluate, evaluationMarkdown, evaluationSentence, scopesOf } from '../books/evaluate.js';
import { bookInfo, readPdf } from '../books/pdf.js';
import { excerpt, marks, searchBooks } from '../books/search.js';
import { select, serialize } from '../design.js';
import { state } from '../state.js';
import { closeAppearance } from './appearance.js';
import { booksIndex, dropBook, loadBooks, saveBook } from './bookstore.js';
import { centerOn } from './canvas.js';
import { $, esc, formatInt, toast } from './dom.js';
import { reveal } from './groups.js';
import { closeReport, show } from './lab.js';
import { isLive } from './live.js';

const paint = (text, query) => marks(text, query).map(([t, on]) => (on ? `<mark>${esc(t)}</mark>` : esc(t))).join('');
const passage = (x, query) => { const short = x.quote || excerpt(x.text, query); return `<figure class="quote"><blockquote>${paint(short, query)}</blockquote><figcaption><b>${esc(x.book)}</b>, pág. ${x.page} do PDF${x.section ? ` · ${esc(x.section)}` : ''}</figcaption>${short === x.text ? '' : `<details><summary>Trecho inteiro</summary><p>${paint(x.text, query)}</p></details>`}</figure>`; };
let turn = 0; // só a janela mais recente escreve na tela
const guard = f => (...a) => f(...a).catch(e => toast(`Não foi possível: ${e.message}.`));

export const showBooks = guard(async () => {
  closeAppearance(); const mine = ++turn, books = (await loadBooks()).map(bookInfo); if (mine !== turn) return;
  const list = books.map(b => `<div class="link-row"><span><b>${esc(b.title)}</b><br>${formatInt(b.pages)} páginas · ${formatInt(b.passages)} trechos · ${b.language === 'pt' ? 'português' : 'inglês'}${b.pagesWithoutText ? ` · ${b.pagesWithoutText} página(s) sem texto` : ''}</span><button class="tool-btn" data-remove="${b.id}" data-title="${esc(b.title)}" aria-label="Remover ${esc(b.title)}">✕</button></div>`).join('');
  show('📖 Livros de referência', 'A avaliação do design cita estes livros, com a página. A leitura é feita aqui, sem IA.', `<label class="file-drop"><input type="file" accept=".pdf,application/pdf" multiple id="book-files"><b>Escolher PDFs</b></label><p class="hint" id="book-status" role="status">${isLive() ? 'Guardados na pasta do agente, em ~/.sysdesign/books: ele usa os mesmos livros, e os trechos que consultar vão para o modelo de IA dele.' : 'Guardados só neste navegador, e não saem do seu computador. Para o agente do opencode usar, abra a página por ele ou peça que ele adicione o PDF.'}</p>
    ${list || '<div class="empty-note">Nenhum livro ainda.</div>'}${books.length ? `<h3>Procurar nos livros</h3><form class="inline-form" data-form="book-search"><input class="text-input" name="q" placeholder="ex.: evento perdido entre banco e fila" aria-label="O que procurar" required><button class="btn btn-ghost">Procurar</button></form><div id="book-results"></div>` : ''}`, {
    actions: books.length && state.components.length ? '<button class="btn btn-primary" data-action="showEvaluation">🎓 Avaliar o design</button>' : '',
    on: { change: e => { if (e.target.id === 'book-files' && e.target.files.length) addFiles([...e.target.files]); }, click: guard(async e => { const { remove, title } = e.target.dataset; if (!remove) return; const book = (await loadBooks()).find(b => b.id === remove); await dropBook(remove); await showBooks(); toast(`“${title}” removido.`, { label: 'Desfazer', run: guard(async () => { await saveBook(book); await showBooks(); }) }); }),
      submit: guard(async e => { const q = e.target.elements.q.value.trim(), found = searchBooks(await booksIndex(), q, { limit: 8 }); $('book-results').innerHTML = found.map(x => passage(x, q)).join('') || '<p class="about">Nenhum trecho encontrado. Tente um termo técnico, em português ou inglês.</p>'; }) },
  });
});
async function addFiles(files) {
  const status = t => { if ($('book-status')) $('book-status').textContent = t; }, failed = []; let ok = 0; $('book-files').disabled = true;
  for (const f of files) try {
    if (f.size > 300e6) throw new Error('é maior que 300 MB');
    status(`Lendo “${f.name}”…`); await saveBook(await readPdf(new Uint8Array(await f.arrayBuffer()), { name: f.name, onPage: (i, n) => status(`Lendo “${f.name}”: página ${i} de ${n}`) })); ok++;
  } catch (e) { failed.push(`${f.name}: ${e.message}`); }
  if (!$('book-status')) return toast(ok ? `${ok} livro(s) adicionado(s).` : failed[0]);
  await showBooks(); if (failed.length) $('book-status').innerHTML = `<span class="warn-note">⚠ ${failed.map(esc).join('<br>')}</span>`; else toast(`${ok} livro(s) adicionado(s).`);
}

const where = t => t.nodes.slice(0, 6).map(n => `<button class="tool-btn" data-goto="${n.id}">${esc(n.name)}</button>`).join(' ') + (t.nodes.length > 6 ? ` e mais ${t.nodes.length - 6}` : '');
export const showEvaluation = guard(async b => {
  if (!state.components.length) return toast('Adicione componentes ou abra um exemplo da Biblioteca.');
  const mine = ++turn, scope = b?.dataset?.scope ? +b.dataset.scope : null; show('🎓 Avaliação do design', '', '<div class="empty-note">Avaliando…</div>');
  const index = await booksIndex().catch(() => null); await new Promise(r => setTimeout(r, 30)); if (mine !== turn) return;
  let e; const design = serialize(); try { e = evaluate(design, index, { scope }); } catch (x) { closeReport(); throw x; }
  const options = scopesOf(design); if (scope !== null && !options.some(o => o.id === scope)) options.unshift({ id: scope, name: e.scope, kind: '' });
  const topic = t => `<div class="tip ${t.level}"><span aria-hidden="true">${t.level === 'atencao' ? '⚠️' : '💡'}</span><span>${esc(t.title)}${t.fix ? ` <b>${esc(t.fix)}</b>` : ''}${t.where?.length ? `<br><code class="src">${esc(t.where[0])}</code>${t.where.length > 1 ? ` e mais ${t.where.length - 1}` : ''}` : ''}<br>${where(t)}${t.passages.map(x => passage(x, t.query)).join('')}${e.books && !t.passages.length ? '<br><span class="hint">Os livros não tratam deste ponto com clareza.</span>' : ''}</span></div>`;
  show('🎓 Avaliação do design', `${e.scope}: ${e.components} componente(s). ${e.books ? `${e.books} livro(s) consultado(s).` : ''}`, `<div class="inline-form"><label class="hint" for="eval-scope">Avaliar</label><select class="config-select" id="eval-scope"><option value="">Design inteiro</option>${options.map(o => `<option value="${o.id}" ${o.id === scope ? 'selected' : ''}>${esc(o.name)}${o.kind ? ` (${esc(o.kind)})` : ''}</option>`).join('')}</select></div>
    <p class="headline">${esc(evaluationSentence(e))}</p>${e.books ? '' : '<p class="warn-note">⚠ Sem livros: a avaliação usa só as regras do simulador. <button class="tool-btn" data-action="showBooks">📖 Adicionar PDFs</button></p>'}
    <div class="dims">${e.dimensions.map(d => `<div><b>${esc(d.label)}</b><span>${d.attention ? `⚠️ ${d.attention}` : d.ideas ? '' : '✓ nada a apontar'} ${d.ideas ? `💡 ${d.ideas}` : ''}</span></div>`).join('')}</div>
    ${e.dimensions.map(d => { const list = e.topics.filter(t => t.dimension === d.id); return list.length ? `<h3>${esc(d.label)}</h3>${list.map(topic).join('')}` : ''; }).join('')}${e.more ? `<p class="hint">E mais ${e.more} ponto(s) de menor gravidade. Avalie um use case por vez para ver todos.</p>` : ''}
    ${e.good.length ? `<h3>O que já ajuda</h3>${e.good.map(g => `<div class="tip"><span aria-hidden="true">✓</span><span>${esc(g.text)}: ${esc(g.nodes.slice(0, 5).join(', '))}</span></div>`).join('')}` : ''}${e.about.length ? `<h3>Para ler sobre as peças usadas</h3>${e.about.map(a => `<div class="tip"><span aria-hidden="true">📖</span><span><b>${esc(a.topic)}</b>${a.passages.map(x => passage(x, a.query)).join('')}</span></div>`).join('')}` : ''}
    <p class="hint">As regras são gerais e os trechos foram escolhidos por palavras, sem IA: confira no livro se o contexto é o mesmo.</p>`, {
    md: evaluationMarkdown(state.title, e), file: 'avaliacao.md', actions: '<button class="btn btn-ghost" data-action="showBooks">📖 Livros</button>',
    on: { change: x => { if (x.target.id === 'eval-scope') showEvaluation({ dataset: { scope: x.target.value } }); }, click: x => { const id = +x.target.dataset.goto; if (id) { closeReport(); reveal(id); select({ kind: 'comp', id }); centerOn(id); } } },
  });
});
export const bookActions = { showBooks, showEvaluation };
