// O que um componente (ou conexão) usa e por quem é usado: a base do foco no canvas.
export function pathOf(edges, sel) {
  const nodes = new Set(), links = new Set();
  const walk = (start, next, end) => { const stack = [start], seen = new Set([start]); while (stack.length) { const id = stack.pop(); nodes.add(id); for (const e of edges) if (e[next] === id) { links.add(e.id ?? e); if (!seen.has(e[end])) { seen.add(e[end]); stack.push(e[end]); } } } };
  if (sel.kind === 'edge') { const e = edges.find(x => x.id === sel.id); if (!e) return null; links.add(e.id); walk(e.from, 'to', 'from'); walk(e.to, 'from', 'to'); }
  else { walk(sel.id, 'to', 'from'); walk(sel.id, 'from', 'to'); }
  return { nodes, links };
}

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Busca por nome, tipo, tabela, arquivo ou problema. Todas as palavras precisam aparecer; o nome vale mais.
export function searchNodes(nodes, query, labelOf = n => n.type, limit = 30) {
  const words = norm(query).split(/\s+/).filter(Boolean); if (!words.length) return [];
  return nodes.map(n => {
    const name = norm(n.name), fields = [['', name], ['tabela', norm((n.tables || []).join(' '))], ['tipo', norm(labelOf(n))], ['serviço', norm(n.repo)], ['arquivo', norm(n.source)], ['problema', norm((n.findings || []).map(f => `${f.rule} ${f.message}`).join(' '))]];
    if (!words.every(w => fields.some(([, t]) => t.includes(w)))) return null;
    const why = fields.find(([, t]) => words.some(w => t.includes(w)));
    return { node: n, why: why[0], score: words.reduce((s, w) => s + (name.startsWith(w) ? 4 : name.includes(w) ? 3 : fields[1][1].includes(w) ? 2 : 1), 0) };
  }).filter(Boolean).sort((a, b) => b.score - a.score || a.node.name.localeCompare(b.node.name)).slice(0, limit);
}
