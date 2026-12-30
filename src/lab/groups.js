import { layout } from '../analysis/index.js';

// Agrupamento: um componente recolhido esconde tudo o que só se alcança através dele, sem sair do próprio serviço (repo).
// Devolve Map(id escondido → id do componente que o representa).
export function hiddenBy(nodes, edges, collapsed) {
  const into = new Map(nodes.map(n => [n.id, []])), out = new Map([[0, []], ...nodes.map(n => [n.id, []])]);
  edges.forEach(e => { into.get(e.to)?.push(e.from); out.get(e.from)?.push(e.to); });
  const hidden = new Map(), service = new Map(nodes.map(n => [n.id, n.repo || '']));
  for (const root of collapsed) {
    if (!into.has(root) || hidden.has(root)) continue;
    const mine = new Set([root]);
    for (let grew = true; grew;) {
      grew = false;
      for (const id of [...mine]) for (const to of out.get(id)) if (!mine.has(to) && service.get(to) === service.get(root) && into.get(to).every(f => mine.has(f))) { mine.add(to); grew = true; }
    }
    mine.delete(root);
    for (const id of mine) hidden.set(id, root);
  }
  // um grupo dentro de outro: vale o de fora
  for (const [id, root] of hidden) { let r = root; while (hidden.has(r)) r = hidden.get(r); hidden.set(id, r); }
  return hidden;
}
// Conexões como aparecem na tela: as internas somem e as repetidas viram uma só.
export function visibleEdges(edges, hidden) {
  const at = id => hidden.get(id) ?? id, seen = new Map();
  for (const e of edges) {
    const from = at(e.from), to = at(e.to), key = `${from}>${to}`;
    if (from === to) continue;
    if (seen.has(key)) seen.get(key).merged.push(e); else seen.set(key, { from, to, edge: e, merged: [e] });
  }
  return [...seen.values()];
}
// Quem vale a pena recolher: por serviço (se houver mais de um), por use case, por endpoint ou por qualquer ponto que se divide. Fica o que mais esconde;
// no empate, a primeira opção, que é a mais fácil de ler.
export function groupRoots(nodes, edges) {
  const useful = list => list.filter(n => hiddenBy(nodes, edges, [n.id]).size > 0).map(n => n.id), first = new Set(edges.filter(e => e.from === 0).map(e => e.to));
  const repoOf = new Map(nodes.map(n => [n.id, n.repo || ''])), many = new Set([...repoOf.values()].filter(Boolean)).size > 1, enters = n => n.repo && !edges.some(e => e.to === n.id && repoOf.get(e.from) === n.repo);
  const options = [...(many ? [enters] : []), n => n.type === 'usecase', n => n.type === 'endpoint', n => ['usecase', 'endpoint'].includes(n.type), n => !first.has(n.id) && edges.some(e => e.from === n.id)].map(f => useful(nodes.filter(f)));
  const size = options.map(ids => hiddenBy(nodes, edges, ids).size), best = Math.max(...size);
  return options[size.findIndex(s => s >= best * 0.8)] ?? [];
}

// Recolhe e reorganiza só o que ficou à vista. Altera x e y dos nós visíveis.
export function arrange(design, collapsed) {
  const hidden = hiddenBy(design.nodes, design.edges, collapsed);
  design.collapsed = [...collapsed];
  design.entry = layout(design.nodes.filter(n => !hidden.has(n.id)), visibleEdges(design.edges, hidden));
  return design;
}
export const AUTO_GROUP = 40;
// Diagramas grandes já abrem recolhidos.
export function autoGroup(design) {
  if (design.nodes.length <= AUTO_GROUP) return design;
  const roots = groupRoots(design.nodes, design.edges);
  return roots.length ? arrange(design, roots) : design;
}
