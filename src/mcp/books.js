// Livros de referência do agente e da página ligada a ele: só o texto extraído, em ~/.sysdesign/books.
import fs from 'node:fs';
import path from 'node:path';
import { bookInfo, checkBook, readPdf } from '../books/pdf.js';
import { buildIndex } from '../books/search.js';
import { home } from './analyzer.js';

const MAX = 300e6, fileOf = id => { if (!/^[0-9a-f]{16}$/.test(id)) throw new Error('livro inválido'); return home('books', `${id}.json`); };
export function createBooks() {
  const cache = new Map(); let index = null, stamp = '';
  const files = () => { const dir = path.dirname(home('books', 'x')); return fs.readdirSync(dir).filter(f => /^[0-9a-f]{16}\.json$/.test(f)).map(f => ({ id: f.slice(0, 16), at: fs.statSync(path.join(dir, f)).mtimeMs })); };
  const read = ({ id, at }) => { if (cache.get(id)?.at !== at) try { cache.set(id, { at, book: checkBook(JSON.parse(fs.readFileSync(fileOf(id), 'utf8'))) }); } catch { return null; } return cache.get(id).book; };
  const all = () => files().map(read).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title));
  const save = raw => { const book = checkBook(raw), file = fileOf(book.id); fs.writeFileSync(file + '.tmp', JSON.stringify(book), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); return bookInfo(book); };
  return {
    all, save, list: () => all().map(bookInfo),
    get: id => { const f = files().find(x => x.id === id); return f ? read(f) : null; },
    remove(id) { const file = fileOf(id); if (!fs.existsSync(file)) throw new Error('livro não encontrado'); fs.unlinkSync(file); cache.delete(id); },
    index() { const now = files().map(f => `${f.id}:${f.at}`).join(); if (!index || now !== stamp) { index = buildIndex(all()); stamp = now; } return index; },
    // um PDF ou todos os de uma pasta (sem entrar em subpastas)
    async add(target, title) {
      const full = path.resolve(target); if (!fs.existsSync(full)) throw new Error(`não encontrado: ${full}`);
      const folder = fs.statSync(full).isDirectory(), list = folder ? fs.readdirSync(full).filter(f => /\.pdf$/i.test(f)).map(f => path.join(full, f)) : [full], added = [], failed = [];
      if (!list.length) throw new Error('nenhum PDF nesta pasta');
      for (const f of list) try {
        if (!/\.pdf$/i.test(f)) throw new Error('só aceita PDF'); if (fs.statSync(f).size > MAX) throw new Error('arquivo maior que 300 MB');
        added.push(save(await readPdf(new Uint8Array(fs.readFileSync(f)), { name: path.basename(f), title: folder ? undefined : title })));
      } catch (e) { if (!folder) throw e; failed.push({ file: path.basename(f), error: e.message }); }
      return { added, ...(failed.length ? { failed } : {}) };
    },
  };
}
