// Id reservado do nó de entrada (Internet).
export const ENTRY = 0;

// Ordem topológica; null se houver ciclo.
export function topo(nodes, edges) {
  const indeg = new Map([[ENTRY, 0], ...nodes.map(n => [n.id, 0])]);
  edges.forEach(e => indeg.set(e.to, indeg.get(e.to) + 1));
  const queue = [...indeg].filter(([, d]) => d === 0).map(([id]) => id), order = [];
  while (queue.length) {
    const id = queue.shift(); order.push(id);
    edges.forEach(e => { if (e.from === id) { indeg.set(e.to, indeg.get(e.to) - 1); if (!indeg.get(e.to)) queue.push(e.to); } });
  }
  return order.length === indeg.size ? order : null;
}

export function wouldCycle(edges, from, to) {
  const stack = [to], seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === from) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    edges.forEach(e => { if (e.from === id) stack.push(e.to); });
  }
  return false;
}
