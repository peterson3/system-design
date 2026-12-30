// Onde ficam os livros: no servidor do agente, quando a página está ligada a ele, ou neste navegador (IndexedDB).
import { checkBook } from '../books/pdf.js';
import { buildIndex } from '../books/search.js';
import { isLive, liveFetch } from './live.js';

const db = () => new Promise((resolve, reject) => { const r = indexedDB.open('sysdesign', 1); r.onupgradeneeded = () => r.result.createObjectStore('books', { keyPath: 'id' }); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(new Error('o navegador não deixou guardar os livros')); });
async function store(mode, work) {
  const base = await db();
  try { return await new Promise((resolve, reject) => { const t = base.transaction('books', mode), r = work(t.objectStore('books')); t.oncomplete = () => resolve(r.result); t.onerror = t.onabort = () => reject(new Error(t.error?.name === 'QuotaExceededError' ? 'falta espaço no navegador' : 'não foi possível guardar o livro')); }); } finally { base.close(); }
}
const call = async (path, init) => { const r = await liveFetch(`/api/books${path}`, init), body = await r.json(); if (!r.ok) throw new Error(body.error); return body; };
const cache = new Map(); let index = null, stamp = '';

export async function loadBooks() {
  if (!isLive()) return (await store('readonly', s => s.getAll())).sort((a, b) => a.title.localeCompare(b.title));
  const list = await call(''); return Promise.all(list.map(async b => { const key = `${b.id}:${b.title}`; if (!cache.has(key)) cache.set(key, checkBook(await call(`/${b.id}`))); return cache.get(key); }));
}
export const saveBook = book => (isLive() ? call(`/${book.id}`, { method: 'PUT', body: JSON.stringify(book) }) : store('readwrite', s => s.put(checkBook(book))));
export const dropBook = id => (isLive() ? call(`/${id}`, { method: 'DELETE' }) : store('readwrite', s => s.delete(id)));
export async function booksIndex() { const books = await loadBooks(), now = books.map(b => `${b.id}:${b.title}`).join(); if (!index || now !== stamp) { index = buildIndex(books); stamp = now; } return index; }
