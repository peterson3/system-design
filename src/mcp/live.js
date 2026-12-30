// Página do simulador em 127.0.0.1, sincronizada com o design do servidor MCP.
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';

const PORTS = Array.from({ length: 10 }, (_, i) => 4517 + i), WAIT = 20_000, MAX = 8e6, MAX_BOOK = 64e6;

// store: { version, by, read(), write(design, by) }; books: { list(), get(id), save(book), remove(id) }
export function createLive({ html, tokenFile, store, books }) {
  let server, url;
  const waiting = new Set();
  let token;
  try { token = fs.readFileSync(tokenFile, 'utf8').trim(); } catch { /* primeira vez */ }
  if (!/^[0-9a-f]{48}$/.test(token || '')) fs.writeFileSync(tokenFile, token = randomBytes(24).toString('hex'), { mode: 0o600 });
  const allowed = req => { const got = Buffer.from(String(req.headers['x-sysdesign'] || '')), want = Buffer.from(token); return got.length === want.length && timingSafeEqual(got, want); };

  function handle(req, res) {
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    const { port } = server.address();
    // outro site não consegue ler nem escrever: o Host tem de ser local e o token vai em um cabeçalho próprio
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return send(403, { error: 'host' });
    const at = new URL(req.url, 'http://x');
    if (req.method === 'GET' && at.pathname === '/') return send(200, fs.readFileSync(html, 'utf8'), 'text/html');
    if (at.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const [, id] = /^\/api\/books(?:\/([0-9a-f]{16}))?$/.exec(at.pathname) || [], shelf = at.pathname.startsWith('/api/books');
    if (at.pathname !== '/api/design' && !(shelf && (id || at.pathname === '/api/books'))) return send(404, { error: 'não encontrado' });
    if (!allowed(req)) return send(401, { error: 'token' });
    const body = (max, use) => {
      const chunks = []; let size = 0;
      req.on('data', c => { size += c.length; if (size > max) { send(413, { error: 'tamanho' }); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { if (res.writableEnded) return; try { use(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { send(400, { error: e.message }); } });
    };
    if (shelf) try {
      if (req.method === 'GET') { const found = id ? books.get(id) : books.list(); return found ? send(200, found) : send(404, { error: 'livro não encontrado' }); }
      if (req.method === 'DELETE' && id) { books.remove(id); return send(200, {}); }
      if (req.method === 'PUT' && id) return body(MAX_BOOK, b => { if (b?.id !== id) throw new Error('livro inválido'); send(200, books.save(b)); });
      return send(405, { error: 'método' });
    } catch (e) { return send(400, { error: e.message }); }
    const current = () => ({ version: store.version, by: store.by, message: store.message, design: store.read() });
    if (req.method === 'GET') {
      if (+at.searchParams.get('since') !== store.version) return send(200, current());
      const done = () => { clearTimeout(timer); waiting.delete(done); if (!res.writableEnded) send(200, current()); };
      const timer = setTimeout(done, WAIT);
      waiting.add(done);
      req.on('close', () => { clearTimeout(timer); waiting.delete(done); });
      return;
    }
    if (req.method !== 'PUT') return send(405, { error: 'método' });
    body(MAX, ({ base, by, design }) => {
      if (base !== store.version) return send(409, current());
      store.write(design, String(by).slice(0, 40));
      send(200, { version: store.version });
    });
  }
  return {
    get url() { return url; },
    notify() { [...waiting].forEach(done => done()); },
    async start() {
      if (url) return url;
      if (!fs.existsSync(html)) throw new Error(`a página não foi encontrada em ${html}: rode npm run build`);
      for (const port of [...PORTS, 0]) {
        server = http.createServer(handle);
        const ok = await new Promise((resolve, reject) => { server.once('error', e => (e.code === 'EADDRINUSE' || e.code === 'EACCES' ? resolve(false) : reject(e))); server.listen(port, '127.0.0.1', () => resolve(true)); });
        if (ok) break;
      }
      server.unref(); // não segura o processo quando o opencode fecha
      return url = `http://127.0.0.1:${server.address().port}/#live=${token}`;
    },
  };
}

export function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  return new Promise(resolve => { const p = spawn(cmd, args, { stdio: 'ignore', detached: true }); p.on('error', () => resolve(false)); p.on('spawn', () => { p.unref(); resolve(true); }); });
}
