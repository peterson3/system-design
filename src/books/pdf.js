// PDF → trechos com página e seção. Roda igual no navegador e no Node; nada sai do computador.
import { plain } from '../lab/text.js';

const SIZE = 1000, LEAST = 80; // caracteres por trecho; menos que isso não diz nada sozinho
const open = async (data, password) => {
  const { getDocument } = await import('unpdf/pdfjs');
  try { return await getDocument({ data, password, useSystemFonts: true, isEvalSupported: false, verbosity: 0 }).promise; }
  catch (e) { throw new Error(e.name === 'PasswordException' ? 'o PDF tem senha: salve uma cópia sem senha' : 'o arquivo não é um PDF válido'); }
};
async function linesOf(page) {
  const lines = []; let text = '', size = 0;
  const end = () => { const t = text.replace(/\s+/g, ' ').trim(); if (t) lines.push({ text: t, size: Math.round(size * 2) / 2 }); text = ''; size = 0; };
  for (const i of (await page.getTextContent()).items) { text += i.str ?? ''; if (i.str?.trim()) size = Math.max(size, i.height || 0); if (i.hasEOL) end(); }
  end(); return lines;
}
const LINK = /https?:\/\/\S+/g;
const nameOf = (meta, file) => { const t = String(meta || '').trim(); return t.length > 5 && !/microsoft word|untitled|sem t[ií]tulo|\.(docx?|indd|pdf|tex|qxd)$/i.test(t) ? t : String(file || 'Livro').replace(/^.*[\\/]/, '').replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim(); };

// pages: [[{ text, size }]] → [{ p, s, t }]: página, seção e texto
export function passagesOf(pages) {
  const sizes = new Map(), seen = new Map(), key = t => t.replace(/\d+/g, '#');
  pages.forEach(lines => { lines.forEach(l => sizes.set(l.size, (sizes.get(l.size) || 0) + l.text.length)); new Set(lines.map(l => key(l.text))).forEach(k => seen.set(k, (seen.get(k) || 0) + 1)); });
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 0, out = []; let now = null, section = '', heading = false;
  const flush = () => { if (now && now.t.length >= LEAST && useful(now.t)) out.push({ ...now, t: now.t.replace(LINK, '').replace(/ {2,}/g, ' ') }); now = null; };
  pages.forEach((lines, i) => {
    for (const { text, size } of lines) {
      if (seen.get(key(text)) >= 5 && text.length < 140) continue; // cabeçalho e rodapé
      if (size >= body * 1.2 && text.length < 120 && /\p{L}{3}/u.test(text)) { flush(); section = (heading ? `${section} ${text}` : text).slice(0, 160); heading = true; continue; }
      heading = false;
      if (now && now.t.length >= SIZE && /[.!?:]["”)]?$/.test(now.t) || now?.t.length > SIZE * 1.6) flush();
      if (!now) now = { p: i + 1, s: section, t: '' };
      // palavra partida no fim da linha
      now.t = /\p{Ll}-$/u.test(now.t) && /^\p{Ll}/u.test(text) ? now.t.slice(0, -1) + text : now.t ? `${now.t} ${text}` : text;
    }
  });
  flush(); return out;
}
// Sumário e índice remissivo citam todo assunto sem explicar nenhum.
// Listas de links também: citam o assunto e mandam ler em outro lugar.
function useful(t) { const words = t.split(/\s+/); return (t.match(LINK) || []).length * 15 < words.length && words.filter(w => /^[\d.,–-]+$/.test(w)).length / words.length < 0.12 && (t.match(/\.{4,}|(?:\. ){4,}/g) || []).length < 2; }
export const bookId = text => { let a = 0x811c9dc5, b = 0x1b873593; for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b) ^ b >>> 13; } return [a, b].map(x => (x >>> 0).toString(16).padStart(8, '0')).join(''); };

export async function readPdf(data, { name, title, password, onPage } = {}) {
  const doc = await open(data, password);
  try {
    const pages = [], meta = await doc.getMetadata().catch(() => null);
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i); pages.push(await linesOf(page)); page.cleanup();
      if (i % 5 === 0 || i === doc.numPages) { onPage?.(i, doc.numPages); await new Promise(r => setTimeout(r)); }
    }
    const passages = passagesOf(pages), blank = pages.filter(l => !l.length).length;
    if (!passages.length) throw new Error(blank > pages.length / 2 ? 'o PDF não tem texto, só imagens: passe por um OCR antes' : 'o PDF não tem texto suficiente');
    return checkBook({ id: bookId(passages.map(x => x.t).join('\n')), title: title || nameOf(meta?.info?.Title, name), pages: pages.length, blank, passages });
  } finally { await doc.loadingTask.destroy(); }
}
// O que entra na biblioteca, venha do leitor, do navegador ou do disco.
export function checkBook(b) {
  const text = (v, max) => String(v ?? '').slice(0, max);
  if (!b || !/^[0-9a-f]{16}$/.test(b.id) || !Array.isArray(b.passages) || !b.passages.length) throw new Error('livro inválido');
  return { id: b.id, title: text(b.title, 200) || 'Livro', pages: Math.max(1, Math.round(+b.pages) || 1), blank: Math.max(0, Math.round(+b.blank) || 0), passages: b.passages.slice(0, 60000).map(x => ({ p: Math.max(1, Math.round(+x.p) || 1), s: text(x.s, 160), t: text(x.t, 4000) })) };
}
export const bookInfo = b => ({ id: b.id, title: b.title, pages: b.pages, passages: b.passages.length, ...(b.blank ? { pagesWithoutText: b.blank } : {}), language: languageOf(b) });
const languageOf = b => { const t = ` ${plain(b.passages.slice(0, 200).map(x => x.t).join(' '))} `, n = r => (t.match(r) || []).length; return n(/ (que|para|uma|com|nao|dos) /g) > n(/ (the|and|that|with|for|this) /g) ? 'pt' : 'en'; };
