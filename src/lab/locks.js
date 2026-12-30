// Quem grava cada tabela, em que ordem, e quais pares podem travar um ao outro (deadlock).
const OPS = { insert: 'insere', update: 'altera', delete: 'exclui', lock: 'trava' };
const key = (t, scope) => `${scope}|${t.toLowerCase()}`;

// Mesma forma para o canvas e para a análise inteira: [{ id, name, type, repo, steps }]
export const lockNodes = design => design.nodes.map(({ id, name, type, repo, steps }) => ({ id, name, type, repo: repo || '', steps: steps || [] }));
export const analysisLockNodes = a => [...a.nodes.values()].map(({ id, name, type, steps }) => ({ id, name, type, repo: a.repo, steps: steps || [] }));

function flatten(by, node, tx = 0, path = []) {
  if (path.includes(node.id)) return [];
  return node.steps.flatMap(s => {
    const t = tx || s.tx;
    if (s.kind !== 'call') return [{ ...s, tx: t, by: node.name }];
    const next = by.get(s.node); return next ? flatten(by, next, t, [...path, node.id]).map(x => ({ ...x, loop: x.loop || s.loop })) : [];
  });
}

// Cada transação vira uma sequência de tabelas, na ordem em que são travadas
function units(steps) {
  const groups = new Map(); let alone = 0;
  steps.forEach(s => { const k = s.tx || `s${alone++}`; groups.has(k) ? groups.get(k).push(s) : groups.set(k, [s]); });
  return [...groups.values()].map(list => {
    const tables = new Map();
    // dentro de um SaveChanges quem decide a ordem é o EF, sempre do mesmo jeito: contam como uma posição só
    list.forEach((s, position) => s.uses.forEach(u => { const k = u.table.toLowerCase(), old = tables.get(k); old ? old.ops.add(u.op) : tables.set(k, { table: u.table, position, ops: new Set([u.op]), at: s.at, loop: false, scan: false }); const x = tables.get(k); x.loop ||= s.loop; x.scan ||= s.scan; }));
    return { transaction: !!list[0].tx, tables };
  });
}

export function lockMap(nodes) {
  const by = new Map(nodes.map(n => [n.id, n])), called = new Set(nodes.flatMap(n => n.steps.filter(s => s.kind === 'call').map(s => s.node)));
  const writers = nodes.filter(n => n.steps.length && !called.has(n.id)).map(n => ({ id: n.id, name: n.name, type: n.type, repo: n.repo, units: units(flatten(by, n)) })).filter(w => w.units.length);
  const tables = new Map(), risks = [];
  for (const w of writers) for (const u of w.units) for (const x of u.tables.values()) {
    const k = key(x.table, w.repo), t = tables.get(k) || tables.set(k, { table: x.table, repo: w.repo, writers: new Map() }).get(k);
    const old = t.writers.get(w.id) || t.writers.set(w.id, { id: w.id, name: w.name, ops: new Set(), at: x.at, transaction: false, loop: false, scan: false }).get(w.id);
    x.ops.forEach(o => old.ops.add(o)); old.transaction ||= u.transaction && u.tables.size > 1; old.loop ||= x.loop; old.scan ||= x.scan;
  }
  // ordem contrária: A trava X e espera Y, B trava Y e espera X
  for (let i = 0; i < writers.length; i++) for (let j = i + 1; j < writers.length; j++) {
    const a = writers[i], b = writers[j]; if (a.repo !== b.repo) continue;
    const found = new Map();
    for (const ua of a.units) for (const ub of b.units) {
      if (ua.tables.size < 2 || ub.tables.size < 2) continue;
      const shared = [...ua.tables.keys()].filter(t => ub.tables.has(t));
      for (const x of shared) for (const y of shared) {
        const ax = ua.tables.get(x), ay = ua.tables.get(y), bx = ub.tables.get(x), by2 = ub.tables.get(y);
        if (!(ax.position < ay.position && by2.position < bx.position)) continue;
        const only = p => p.ops.size === 1 && p.ops.has('insert'), soft = [ax, ay, bx, by2].some(only);
        found.set([x, y].sort().join(), { severity: soft ? 'media' : 'alta', first: ax.table, second: ay.table, soft, at: [ax.at, ay.at, by2.at, bx.at] });
      }
    }
    for (const f of found.values()) risks.push({ kind: 'ordem', ...f, a: a.name, b: b.name, ids: [a.id, b.id], repo: a.repo,
      message: `${a.name} trava ${f.first} e depois ${f.second}; ${b.name} faz o contrário. Rodando juntos no mesmo registro, um espera o outro e o banco derruba um deles.`,
      fix: `Escolha uma ordem para todos (por exemplo ${[f.first, f.second].join(' → ')}) e siga-a nos dois.${f.soft ? ' Um dos lados só insere, então o choque depende de índices e chaves estrangeiras.' : ''}` });
  }
  for (const w of writers) for (const u of w.units) for (const x of u.tables.values()) {
    const others = [...(tables.get(key(x.table, w.repo)).writers.values())].filter(o => o.id !== w.id).map(o => o.name);
    if (u.transaction && x.loop && !(x.ops.size === 1 && x.ops.has('insert'))) risks.push({ kind: 'linhas', severity: 'media', first: x.table, second: null, a: w.name, b: others[0] ?? w.name, ids: [w.id], repo: w.repo, at: [x.at],
      message: `${w.name} grava várias linhas de ${x.table}, uma a uma, na mesma transação. Duas execuções com as linhas em ordem diferente se travam.`, fix: 'Ordene pela chave antes do laço ou use um único UPDATE.' });
    if (x.scan && others.length) risks.push({ kind: 'varredura', severity: 'media', first: x.table, second: null, a: w.name, b: others[0], ids: [w.id], repo: w.repo, at: [x.at],
      message: `${w.name} altera ${x.table} sem índice no filtro: trava muito mais linhas do que muda e segura ${others.slice(0, 3).join(', ')}.`, fix: 'Crie o índice do filtro ou processe em lotes pequenos.' });
  }
  const order = ['alta', 'media'];
  const unique = [...new Map(risks.map(r => [`${r.kind}|${r.a}|${r.b}|${r.first}|${r.second}`, r])).values()].sort((x, y) => order.indexOf(x.severity) - order.indexOf(y.severity));
  return {
    writers: writers.length, risks: unique,
    sequences: writers.flatMap(w => w.units.filter(u => u.tables.size > 1).map(u => ({ id: w.id, name: w.name, tables: [...u.tables.values()].sort((a, b) => a.position - b.position).map(t => ({ table: t.table, position: t.position, ops: [...t.ops].map(o => OPS[o]) })) }))),
    tables: [...tables.values()].map(t => ({ ...t, writers: [...t.writers.values()].map(w => ({ ...w, ops: [...w.ops].map(o => OPS[o]) })) })).sort((a, b) => b.writers.length - a.writers.length || a.table.localeCompare(b.table)),
  };
}

export function locksMarkdown(title, m) {
  const cell = s => String(s).replace(/\|/g, '\\|');
  return [`# Locks e deadlocks: ${title || 'design'}`, '', `${m.writers} entradas gravam em ${m.tables.length} tabelas. Riscos: ${m.risks.length}. Lido do código, sem olhar o banco.`, '',
    ...(m.risks.length ? ['| Risco | Onde | O que fazer |', '|---|---|---|', ...m.risks.map(r => `| ${r.severity} | ${cell(r.message)} (${[...new Set(r.at)].join(', ')}) | ${cell(r.fix)} |`), ''] : []),
    '| Tabela | Quem grava |', '|---|---|', ...m.tables.map(t => `| ${cell(t.table)} | ${cell(t.writers.map(w => `${w.name} (${w.ops.join(', ')})`).join('; '))} |`), ''].join('\n');
}
