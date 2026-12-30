// Medições reais: k6 (resumo ou --out json), JMeter e CSV de APM → { source, global, items }.
import { number, parseCSV, plain } from './text.js';

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
const NAMES = { name: ['name', 'label', 'component', 'componente', 'endpoint', 'route', 'rota', 'operation', 'transaction', 'resource', 'servico', 'service'], method: ['method', 'verb', 'verbo'],
  rps: ['rps', 'throughput', 'req/s', 'requests/s', 'vazao', 'tps'], avg: ['avg', 'average', 'mean', 'media', 'avgms', 'latencia'], p99: ['p99', '99% line', 'p99ms', '99%', '99th'], errorPct: ['error %', 'error%', 'errorpct', 'errorrate', 'erro', 'erro %', 'errors', 'error'] };

function k6Summary(d) {
  const items = new Map(), global = {};
  for (const [key, m] of Object.entries(d.metrics)) {
    const v = m.values || m, [, metric, tags] = key.match(/^([^{]+)(?:\{(.*)\})?$/) || [], tag = t => tags?.match(new RegExp(`(?:^|,\\s*)${t}:([^,]+)`))?.[1]?.trim();
    const name = tag('name') || tag('url');
    if (tags && !name) continue; // recorte por status, cenário etc.
    const label = name && (/^[A-Z]+ /.test(name) || !tag('method') ? name : `${tag('method')} ${name}`), t = name ? items.get(label) || items.set(label, { name: label }).get(label) : global;
    if (metric === 'http_req_duration') { t.avg = v.avg ?? null; t.p99 = v['p(99)'] ?? null; }
    if (metric === 'http_reqs') t.rps = v.rate ?? null;
    if (metric === 'http_req_failed') t.errorPct = (v.rate ?? v.value ?? 0) * 100;
  }
  if (global.avg == null && !items.size) throw new Error('o resumo do k6 não tem http_req_duration');
  return { source: 'k6', global, items: [...items.values()].filter(i => i.avg != null) };
}
function k6Points(text) {
  const by = new Map(); let first = Infinity, last = 0;
  for (const line of text.split('\n')) {
    if (!line.includes('"Point"') || !/"http_req_(duration|failed)"/.test(line)) continue;
    let p; try { p = JSON.parse(line); } catch { continue; } // última linha cortada
    const { tags = {}, value, time } = p.data, name = `${tags.method || 'GET'} ${tags.name || tags.url || ''}`, t = Date.parse(time);
    const i = by.get(name) || by.set(name, { name, ms: [], failed: 0 }).get(name);
    if (p.metric === 'http_req_failed') { i.failed += value; continue; }
    i.ms.push(value); first = Math.min(first, t); last = Math.max(last, t);
  }
  const seconds = Math.max(1, (last - first) / 1000), stat = (ms, failed) => { ms.sort((a, b) => a - b); return { avg: ms.reduce((s, v) => s + v, 0) / ms.length, p99: quantile(ms, 0.99), rps: ms.length / seconds, errorPct: failed / ms.length * 100 }; };
  const list = [...by.values()].filter(i => i.ms.length);
  if (!list.length) throw new Error('o arquivo do k6 não tem requisições HTTP');
  const all = list.reduce((s, i) => s.concat(i.ms), []);
  return { source: 'k6', global: stat(all, list.reduce((s, i) => s + i.failed, 0)), items: list.map(i => ({ name: i.name, ...stat(i.ms, i.failed) })) };
}
function table(text) {
  const { names, rows } = parseCSV(text), keys = names.map(plain), at = Object.fromEntries(Object.entries(NAMES).map(([k, list]) => [k, keys.findIndex(n => list.includes(n.replace(/[_ ]?ms$/, '').replace(/_/g, ' ')) || list.includes(n))]));
  if (at.name < 0 || at.avg < 0) throw new Error('o CSV precisa ter ao menos as colunas name e avg (ms); rps, p99 e error % são opcionais');
  const jmeter = keys.includes('label') && keys.includes('# samples');
  const items = rows.map(r => ({ name: [at.method >= 0 && r[at.method], r[at.name]].filter(Boolean).join(' ').trim(), ...Object.fromEntries(['rps', 'avg', 'p99', 'errorPct'].map(k => [k, at[k] < 0 ? null : number(r[at[k]])])) })).filter(i => i.name && i.avg !== null);
  const total = items.findIndex(i => /^total$/i.test(i.name)), global = total < 0 ? {} : items.splice(total, 1)[0];
  if (!items.length && global.avg == null) throw new Error('nenhuma linha com nome e latência');
  return { source: jmeter ? 'JMeter' : 'CSV', global, items };
}
export function parseMeasurements(text) {
  const t = text.trimStart();
  if (t[0] !== '{') return table(text);
  let d; try { d = JSON.parse(t); } catch { return k6Points(text); }
  if (d.metrics) return k6Summary(d);
  if (d.type) return k6Points(text);
  throw new Error('formato não reconhecido: use o resumo do k6, k6 --out json ou CSV');
}

// ── De qual componente é cada medição ──
const squash = s => plain(s).replace(/[^a-z0-9]/g, '');
const route = name => { const [, verb = '', path] = name.trim().match(/^(?:([A-Z]+)\s+)?(\S*)$/i) || []; return path && { verb: verb.toUpperCase(), path: path.replace(/^\w+:\/\/[^/]+|^\$?\{[^}]*\}(?=\/)|[?#].*$/g, '').replace(/\/+$/, '') || '/' }; };
export function matchRoute(name, template) {
  const a = route(name), b = route(template);
  if (!a || !b || !a.path.startsWith('/') || !b.path.startsWith('/') || (a.verb && b.verb && a.verb !== b.verb)) return 0;
  const x = a.path.toLowerCase().split('/'), y = b.path.toLowerCase().split('/');
  if (x.length !== y.length) return 0;
  let same = 1;
  for (let i = 0; i < x.length; i++) if (/[{:]/.test(y[i]) || /[{:]/.test(x[i])) same += 0.1; else if (x[i] === y[i]) same++; else return 0;
  return same; // mais trechos iguais = rota mais específica
}
export function matchNode(nodes, name) {
  const exact = nodes.filter(n => squash(n.name) === squash(name));
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const ranked = nodes.map(n => [matchRoute(name, n.name), n]).filter(([s]) => s).sort((a, b) => b[0] - a[0]);
  return ranked.length && ranked[0][0] !== ranked[1]?.[0] ? ranked[0][1] : null;
}
