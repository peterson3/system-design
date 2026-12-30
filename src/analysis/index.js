// Converte o relatório do analisador .NET (tools/dotnet-analyzer) em um design do simulador. Sem DOM.
import { COMP_DEFS, makeConfig } from '../components/index.js';
import { topo } from '../engine/index.js';
import { matchRoute } from '../lab/measurements.js';
import { originFromCode } from '../lab/origin.js';

export const SEVERITIES = ['alta', 'media', 'baixa', 'info'];
// Conta como problema em aberto: informativos, falsos positivos e riscos aceitos ficam de fora.
export const VERDICTS = ['confirmado', 'falso', 'aceito'];
export const isOpen = f => f.severity !== 'info' && !['falso', 'aceito'].includes(f.review?.verdict);
// o mesmo trecho compartilhado aparece em vários nós, mas é um problema só
const distinct = list => [...new Map(list.map(f => [`${f.rule}|${f.file}|${f.line}`, f])).values()].filter(isOpen);
export const isAnalysis = raw => raw?.kind === 'dotnet-analysis';

export function parseAnalysis(raw) {
  if (!isAnalysis(raw) || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges) || !Array.isArray(raw.entries)) throw new Error('o arquivo não é uma análise .NET');
  if (raw.version !== 1) throw new Error('a análise foi gerada por outra versão do analisador');
  const nodes = new Map(raw.nodes.filter(n => Object.hasOwn(COMP_DEFS, n.type)).map(n => [n.id, n]));
  const out = new Map([...nodes.keys()].map(id => [id, []]));
  raw.edges.forEach(e => { if (nodes.has(e.from) && nodes.has(e.to)) out.get(e.from).push(e); });
  const entries = raw.entries.filter(e => nodes.has(e.node)).map(e => {
    const reached = [...reach([e.node], out)];
    const findings = distinct(reached.flatMap(id => nodes.get(id).findings || []));
    return { ...e, weight: Math.max(0, +e.weight || 0), size: reached.length, findings: findings.length, severe: findings.filter(f => f.severity === 'alta').length };
  });
  if (!entries.length) throw new Error('nenhum endpoint, consumidor ou job foi encontrado no código');
  return { repos: raw.repos || {}, tables: Array.isArray(raw.tables) ? raw.tables : [], repo: String(raw.repo || 'Repositório'), env: String(raw.env || ''), rps: +raw.rps || null, pod: raw.pod || {}, notes: (raw.notes || []).map(String), nodes, out, entries };
}

export function reach(ids, out) {
  const seen = new Set(), stack = [...ids];
  while (stack.length) { const id = stack.pop(); if (!seen.has(id)) { seen.add(id); out.get(id).forEach(e => stack.push(e.to)); } }
  return seen;
}

// Seleção inicial: o que os testes de carga exercitam; sem eles, os mais problemáticos.
export function defaultSelection(a) {
  const tested = a.entries.filter(e => e.kind === 'http' && e.weight > 0), all = a.entries.filter(e => e.kind === 'http');
  const pick = tested.length && tested.length < all.length ? tested : [...(all.length ? all : a.entries)].sort((x, y) => y.severe - x.severe || y.findings - x.findings || y.size - x.size).slice(0, 6);
  return new Map(pick.map(e => [e.id, e.weight || 1]));
}

const JOB = 'job', HTTP = 'http';

// selection: Map(id da entrada → peso)
export const analysisToDesign = (analysis, selection) => systemToDesign([{ analysis, selection }]);

// Um ou mais repositórios no mesmo desenho. Entre eles, liga chamadas HTTP ao endpoint de mesma rota e filas de mesmo nome.
export function systemToDesign(parts) {
  const many = parts.length > 1, nodes = new Map(), out = new Map(), joined = [], notes = [];
  if (many && new Set(parts.map(p => p.analysis.repo)).size < parts.length) throw new Error('há dois repositórios com o mesmo nome');
  const keyIn = (a, id) => (!many || id.startsWith('mq:') ? id : `${a.repo}|${id}`);
  for (const { analysis: a } of parts) for (const [id, n] of a.nodes) {
    const key = keyIn(a, id);
    if (!nodes.has(key)) { nodes.set(key, { ...n, repo: a.repo }); out.set(key, []); }
    else if (nodes.get(key).repo !== a.repo) { const old = nodes.get(key); old.repo = ''; old.config = { ...old.config, ...n.config }; } // fila em comum: não é de nenhum dos dois, e só quem consome sabe do retry
    out.get(key).push(...a.out.get(id).map(e => ({ ...e, from: key, to: keyIn(a, e.to) })));
  }
  if (many) for (const { analysis: a } of parts) for (const [id, n] of a.nodes) {
    if (n.type !== 'httpcall') continue;
    const from = keyIn(a, id), found = n.route ? parts.filter(p => p.analysis !== a).flatMap(p => p.analysis.entries.filter(e => e.kind === HTTP).map(e => ({ p: p.analysis, e, score: matchRoute(n.route, e.label) }))).filter(x => x.score >= 2).sort((x, y) => y.score - x.score) : [];
    if (!found.length || found[1]?.score === found[0].score) continue;
    const to = keyIn(found[0].p, found[0].e.node), label = `${a.repo}: ${n.name} → ${found[0].p.repo}: ${found[0].e.label}`;
    if (reach([to], out).has(from)) { notes.push(`Chamada circular não desenhada: ${label}.`); continue; }
    out.set(from, out.get(from).map(e => (e.to.includes('|ext:') ? { ...e, to } : e)));
    joined.push(label);
  }
  const rpsOf = p => p.analysis.rps || 100, active = parts.filter(p => p.selection.size), rps = active.reduce((s, p) => s + rpsOf(p), 0) || 100;
  const chosen = active.flatMap(p => p.analysis.entries.filter(e => p.selection.has(e.id)).map(e => ({ p, e, node: keyIn(p.analysis, e.node), via: e.via && keyIn(p.analysis, e.via), weight: p.selection.get(e.id) })));
  const ids = reach(chosen.map(c => c.node), out), list = [], links = [];
  const total = (p, job) => chosen.filter(c => c.p === p && (c.e.kind === JOB) === job).reduce((s, c) => s + c.weight, 0) || 1;

  // pods: réplicas, HPA e CPU vindos do repositório de config
  for (const p of active) {
    if (!chosen.some(c => c.p === p && c.e.kind === HTTP)) continue;
    const { replicas, min, max, target, cpu } = p.analysis.pod, start = min || replicas || 2, id = keyIn(p.analysis, '@pod');
    list.push({ id, type: 'k8s', name: p.analysis.repo, repo: p.analysis.repo, config: { instances: start, autoscale: !!(max > start), maxInstances: max || start, scaleTarget: target || 65, cpuLimit: cpu || 500, timeout: 0 } });
    links.push({ from: '@in', to: id, ratio: rpsOf(p) / rps * 100 });
  }
  const fed = id => [...ids].some(from => out.get(from).some(e => e.to === id));
  for (const { p, e, node, via, weight } of chosen) {
    const share = weight / total(p, e.kind === JOB) * 100;
    if (e.kind === HTTP) links.push({ from: keyIn(p.analysis, '@pod'), to: node, ratio: share });
    else if (e.kind === JOB) links.push({ from: '@in', to: node, ratio: 100 / rps / 60 * weight }); // peso 1 = um disparo por minuto
    else if (nodes.has(via) && !fed(via)) { ids.add(via); links.push({ from: '@in', to: via, ratio: share * rpsOf(p) / rps }); }
  }
  for (const id of ids) {
    list.push({ ...nodes.get(id), id });
    out.get(id).forEach(e => { if (ids.has(e.to)) links.push(e); });
  }
  // volumes medidos entram pela análise; sem eles, 100 mil linhas é suposição
  const known = new Map(parts.map(p => [p.analysis.repo, new Set(p.analysis.tables.filter(t => t.rows != null).map(t => t.name))])), config = new Map(parts.map(p => [p.analysis.repo, !!(p.analysis.pod.replicas || p.analysis.pod.min)]));
  const podsOf = new Map(parts.map(p => [p.analysis.repo, p.analysis.pod.min || p.analysis.pod.replicas || 1]));
  const index = new Map([['@in', 0], ...list.map((n, i) => [n.id, i + 1])]);
  const keyOf = (n, id) => (many ? `${n.repo}|${id}` : id);
  const cards = list.map((n, i) => ({
    id: i + 1, type: n.type, name: String(n.name), repo: many ? n.repo : '', tables: n.tables || [], steps: (n.steps || []).flatMap(s => (s.kind !== 'call' ? [{ ...s, node: undefined }] : index.has(keyOf(n, s.node)) ? [{ ...s, node: index.get(keyOf(n, s.node)) }] : [])), config: makeConfig(n.type, n.config?.lock === 'process' ? { ...n.config, lockPods: podsOf.get(n.repo) } : n.config),
    findings: n.findings || [], source: n.source || '', detail: n.detail || '',
    origin: originFromCode({ ...n, config: n.config || {} }, { rowsKnown: !!n.tables?.length && n.tables.every(t => known.get(n.repo)?.has(t)), podKnown: config.get(n.repo) }),
  }));
  const edges = links.map(e => ({ from: index.get(e.from), to: index.get(e.to), ratio: +(+e.ratio).toPrecision(4), traffic: 'all', async: !!e.async, why: e.why || '' }));
  const entry = layout(cards, edges);
  const findings = distinct(cards.flatMap(n => n.findings)), severe = findings.filter(f => f.severity === 'alta').length, repos = parts.map(p => p.analysis), title = repos.map(a => a.repo).join(' + ');
  if (many) notes.unshift(joined.length ? `Ligações entre repositórios: ${joined.join('; ')}. Elas chegam direto ao endpoint, sem passar pelos pods do destino.` : 'Nenhuma chamada ou fila em comum foi encontrada entre os repositórios.');
  return {
    version: 1, title, auto: false, entry, nodes: cards, edges, joined: joined.length,
    desc: `Gerado do código de ${title}: ${chosen.length} de ${repos.reduce((s, a) => s + a.entries.length, 0)} entradas, ${findings.length} achados (${severe} graves).`,
    notes: [...notes, ...repos.flatMap(a => a.notes.map(n => (many ? `${a.repo}: ${n}` : n)))],
    repos: repos.map(a => ({ name: a.repo, env: a.env, rps: a.rps, config: a.repos.config, loadTests: a.repos.loadTests })),
    tries: ['Informe o volume real das tabelas em cada query: é o que mais muda o resultado.', 'Selecione um use case e ajuste o peso de cada caminho.', 'Aumente a variação aleatória ou a taxa de erro das integrações externas.'],
    load: { rps, burst: 3, p99: 500, maxErr: 1 },
  };
}

// Colunas pela maior distância até a entrada; linhas pela média de quem aponta para o nó.
export function layout(nodes, edges) {
  const order = topo(nodes, edges), col = new Map([[0, 0]]), into = id => edges.filter(e => e.to === id).map(e => e.from), from = id => edges.filter(e => e.from === id).map(e => e.to);
  if (!order) throw new Error('as conexões formam um ciclo');
  order.forEach(id => col.set(id, Math.max(0, ...into(id).map(f => col.get(f) + 1))));
  const last = Math.max(...col.values());
  // bancos, caches e serviços externos ficam na última coluna: são compartilhados
  nodes.forEach(n => { if (!from(n.id).length) col.set(n.id, Math.max(col.get(n.id), last)); });
  const columns = Array.from({ length: last + 1 }, () => []);
  order.forEach(id => columns[col.get(id)].push(id));
  const row = new Map();
  const spread = c => c.forEach((id, i) => row.set(id, i - (c.length - 1) / 2));
  columns.forEach(spread);
  const mean = (list, fallback) => (list.length ? list.reduce((s, id) => s + row.get(id), 0) / list.length : fallback);
  for (let pass = 0; pass < 8; pass++) {
    const near = pass % 2 ? from : into;
    (pass % 2 ? [...columns].reverse() : columns).forEach(c => { c.sort((x, y) => mean(near(x), row.get(x)) - mean(near(y), row.get(y))); spread(c); });
  }
  const top = Math.min(...row.values()), at = id => ({ x: 40 + col.get(id) * 230, y: 60 + (row.get(id) - top) * 125 });
  nodes.forEach(n => Object.assign(n, at(n.id)));
  return at(0);
}
