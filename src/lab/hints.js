// Dicas que leem o desenho: cada regra olha um componente e o que está ligado a ele.
import { COMP_DEFS } from '../components/index.js';

const cat = n => COMP_DEFS[n.type].cat, isDb = n => ['sql', 'nosql'].includes(cat(n)), consumes = n => !!COMP_DEFS[n.type].buffer, external = n => cat(n) === 'ext';
const app = n => ['compute', 'dotnet'].includes(cat(n)), names = list => list.slice(0, 3).map(n => n.name).join(', ') + (list.length > 3 ? ` e mais ${list.length - 3}` : '');
const HOPS = 5; // serviços síncronos em série a partir dos quais vale o aviso

// Devolve [{ level: 'atencao' | 'ideia', rule, text }]. x: { ins, outs, load }
const RULES = [
  (n, x) => { const slow = x.outs.filter(o => external(o.node) && !o.edge.async); return app(n) && slow.length && !consumesFrom(x) && ['atencao', 'sync-external', `Espera ${names(slow.map(o => o.node))} para responder. Se o parceiro travar, este componente trava junto: ponha uma fila no meio ou uma resposta alternativa.`]; },
  (n, x) => { const w = x.outs.filter(o => isDb(o.node)); return app(n) && w.length > 1 && ['ideia', 'dual-write', `Usa ${names(w.map(o => o.node))}. Se grava em mais de um, não há transação entre eles: grave em um e propague por evento (outbox).`]; },
  (n, x) => { const db = x.outs.filter(o => isDb(o.node)), q = x.outs.filter(o => consumes(o.node) && !o.node.config.outbox); return app(n) && db.length && q.length && ['atencao', 'outbox', `Grava no banco e publica em ${names(q.map(o => o.node))}. Se cair entre os dois, o evento some: grave o evento na mesma transação (outbox).`]; },
  (n, x) => { const apps = x.ins.filter(i => i.node && app(i.node)); const owners = new Set(apps.map(i => i.node.repo || i.node.id)); return isDb(n) && owners.size > 1 && apps.some(i => i.node.type === 'microservice' || i.node.repo) && !apps.every(i => i.node.type === 'dbquery' && i.node.repo === apps[0].node.repo) && ['atencao', 'shared-db', `Vários serviços usam este banco (${names(apps.map(i => i.node))}). Uma mudança de tabela quebra os outros: defina um dono e exponha os dados por API ou evento.`]; },
  (n, x) => { const c = n.config; return isDb(n) && c.replicas === 0 && (c.instances ?? 1) <= 1 && x.busy && ['atencao', 'single-db', 'Banco sem réplica: é um ponto único de falha. Uma réplica também serve para leituras que aceitam atraso.']; },
  (n, x) => isDb(n) && n.config.replicas > 0 && x.load.readPct < 40 && ['ideia', 'replica-write', 'O tráfego é mais de escrita: réplica protege contra falha, mas não aumenta a capacidade de gravação.'],
  n => n.config.hotGB > n.config.ramGB && ['atencao', 'hot-set', `Os dados mais usados (${n.config.hotGB} GB) não cabem na memória (${n.config.ramGB} GB): cada leitura vai ao disco ou se perde.`],
  (n, x) => cat(n) === 'cache' && x.outs.length === 0 && x.ins.length > 0 && !x.ins.some(i => i.node && x.outsOf(i.node.id).some(o => isDb(o.node) || o.node.type === 'dbquery')) && ['ideia', 'cache-only', 'Nada neste desenho serve de origem para este cache. Se ele esvaziar, de onde vêm os dados?'],
  (n, x) => cat(n) === 'cache' && x.load.readPct < 30 && ['ideia', 'cache-write', `Só ${x.load.readPct}% do tráfego é leitura: o cache ajuda pouco e ainda precisa ser invalidado a cada gravação.`],
  n => n.type === 'redis' && n.config.writePolicy === 'back' && ['atencao', 'write-back', 'Em write-back, o dado fica só no cache por um tempo: se o Redis cair, a gravação se perde.'],
  (n, x) => consumes(n) && !x.outs.length && ['atencao', 'no-consumer', 'Ninguém consome esta fila: ela só cresce.'],
  n => n.type === 'rabbitmq' && !n.config.dlq && ['atencao', 'no-dlq', `Sem DLQ, a mensagem com defeito ${n.config.onFail === 'requeue' ? 'volta sem parar e ocupa o consumidor' : 'some'}. Ligue a DLQ e monitore o tamanho dela.`],
  n => consumes(n) && n.config.delivery === 'alo' && !n.config.idempotent && ['ideia', 'at-least-once', 'A entrega é “pelo menos uma vez”: o consumidor vai receber repetidas. Guarde os ids já processados ou use gravação que possa repetir.'],
  n => n.config.delivery === 'amo' && ['atencao', 'at-most-once', 'A entrega é “no máximo uma vez”: em uma falha, a mensagem se perde. Só serve para dado descartável.'],
  n => n.type === 'kafka' && n.config.acks !== 'all' && ['atencao', 'kafka-acks', 'Sem acks=all, a queda do líder pode perder mensagens já confirmadas.'],
  n => ['kafka', 'newsql', 'cassandra'].includes(n.type) && n.config.rf < 3 && ['atencao', 'low-rf', `Com ${n.config.rf} cópia(s), perder um nó já ameaça os dados ou as gravações. O usual é 3.`],
  n => n.config.retries > 0 && !n.config.breaker && ['atencao', 'retry-storm', `Repete até ${n.config.retries} vez(es) sem circuit breaker: quando o destino está mal, recebe ainda mais carga.`],
  (n, x) => { const up = x.ins.find(i => i.node?.config.timeout > 0 && n.config.timeout > 0 && i.node.config.timeout < n.config.timeout && !i.edge.async); return up && ['ideia', 'timeout-order', `${up.node.name} desiste em ${up.node.config.timeout} ms, mas aqui o limite é ${n.config.timeout} ms: o trabalho continua sem ninguém esperando. O limite deve diminuir a cada camada.`]; },
  n => n.type === 'lb' && n.config.sticky && ['ideia', 'sticky', 'Sessão fixa desequilibra as instâncias e perde a sessão quando uma cai. Guarde a sessão no Redis ou use token.'],
  (n, x) => ['lb', 'apigateway', 'proxy'].includes(n.type) && x.outs.length === 1 && app(x.outs[0].node) && x.outs[0].node.config.instances === 1 && !x.outs[0].node.config.autoscale && !['serverless', 'k8s', 'endpoint'].includes(x.outs[0].node.type) && ['ideia', 'lb-one', `Só há uma instância de ${x.outs[0].node.name} atrás dele. Com duas, já dá para publicar versão sem parada.`],
  (n, x) => n.config.autoscale && x.outs.some(o => isDb(o.node) && (o.node.config.instances ?? 1) <= 1) && ['ideia', 'scale-db', `Escala sozinho, mas ${names(x.outs.filter(o => isDb(o.node)).map(o => o.node))} não. Confira se pods × conexões cabem no banco.`],
  n => n.config.lock && n.config.lock !== 'none' && ['atencao', 'lock', 'Um lock faz os pedidos passarem um a um. Trave por registro e deixe I/O de fora do trecho travado.'],
  n => n.config.blocking && ['atencao', 'blocking', 'Espera síncrona segura uma thread parada. Sob carga, faltam threads e tudo fica lento: use await até o fim.'],
  n => n.type === 'dbquery' && n.config.access === 'scan' && n.config.rows >= 1e5 && ['atencao', 'scan', 'Lê a tabela inteira a cada chamada: vai piorar conforme ela cresce. Veja se um índice cobre o filtro.'],
  n => n.config.executions > 1 && !n.config.parallelRuns && ['atencao', 'n-plus-one', `Roda ${n.config.executions} vezes por pedido, uma após a outra. Busque tudo em uma chamada.`],
  n => n.type === 'dbquery' && n.config.returned > 1000 && ['ideia', 'big-result', `Devolve ${n.config.returned.toLocaleString('pt-BR')} linhas. Alguém lê tudo isso? Pagine ou resuma no banco.`],
  (n, x) => n.type === 'endpoint' && (n.config.verb || 'GET') !== 'GET' && n.config.outputCache > 0 && ['atencao', 'cache-post', 'Cache de resposta em operação que grava pode fazer a gravação não acontecer.'],
  n => n.type === 'nosql' && n.config.hotKey > 0 && ['atencao', 'hot-key', `${n.config.hotKey}% do tráfego cai em uma chave: acrescentar partições não ajuda. Divida a chave ou ponha cache na frente.`],
  (n, x) => n.type === 'serverless' && x.outs.some(o => cat(o.node) === 'sql') && ['atencao', 'lambda-sql', 'Cada execução pode abrir uma conexão no banco relacional. Use um proxy de conexões e limite a concorrência.'],
  n => n.type === 'graphql' && !n.config.dataloader && ['atencao', 'dataloader', 'Sem DataLoader, cada item da lista vira uma busca (N+1).'],
  n => n.type === 'scheduler' && !n.config.leader && ['atencao', 'no-leader', 'Sem eleição de líder, duas instâncias rodam o mesmo job.'],
  n => n.type === 'auth' && n.config.token === 'opaque' && ['ideia', 'opaque', 'Token opaco é conferido no servidor a cada pedido: dá para cancelar na hora, mas o login vira dependência de tudo.'],
  n => n.type === 'observability' && n.config.sampling === 100 && ['ideia', 'sampling', 'Guardar 100% dos traces custa caro em volume alto. Guarde todos os erros e uma amostra do resto.'],
  n => ['s3', 'fileserver'].includes(n.type) && n.config.payloadKB > 5000 && ['ideia', 'big-file', 'Arquivos grandes: envie em partes e direto do cliente, com URL assinada.'],
  (n, x) => x.busy && !x.ins.length && ['ideia', 'orphan', 'Nada chama este componente: ligue uma entrada ou remova-o do desenho.'],
];
const consumesFrom = x => x.ins.length > 0 && x.ins.every(i => i.node && (consumes(i.node) || i.edge.async));

function linker(design) {
  const by = new Map(design.nodes.map(n => [n.id, n])), ins = new Map(), outs = new Map();
  for (const e of design.edges) { if (by.has(e.to)) ins.set(e.to, [...(ins.get(e.to) || []), { edge: e, node: by.get(e.from) }]); if (by.has(e.to)) outs.set(e.from, [...(outs.get(e.from) || []), { edge: e, node: by.get(e.to) }]); }
  return { ins: id => ins.get(id) || [], outs: id => outs.get(id) || [] };
}
function apply(design, links, n) {
  const x = { ins: links.ins(n.id), outs: links.outs(n.id), outsOf: links.outs, load: { readPct: 80, ...design.load }, busy: design.nodes.length > 1 };
  return RULES.map(rule => rule(n, x)).filter(Boolean).map(([level, rule, text]) => ({ level, rule, text })).sort((a, b) => (a.level === b.level ? 0 : a.level === 'atencao' ? -1 : 1));
}
export const hintsFor = (design, id) => { const n = design.nodes.find(x => x.id === id); return n ? apply(design, linker(design), n) : []; };

// Todas, juntando os componentes com a mesma dica (o texto cita valores e vizinhos, então precisa ser igual), e o que só se vê no conjunto.
export function allHints(design) {
  const groups = new Map(), links = linker(design), depth = new Map();
  for (const n of design.nodes) for (const h of apply(design, links, n)) { const k = `${h.rule}|${h.text}`, g = groups.get(k) || groups.set(k, { ...h, nodes: [] }).get(k); g.nodes.push({ id: n.id, name: n.name }); }
  const walk = (id, seen) => { if (depth.has(id)) return depth.get(id); if (seen.has(id)) return []; const n = design.nodes.find(x => x.id === id), self = n && cat(n) === 'compute' ? [n] : []; let best = []; for (const o of links.outs(id)) if (!o.edge.async && !consumes(n || o.node)) { const p = walk(o.node.id, new Set([...seen, id])); if (p.length > best.length) best = p; } depth.set(id, [...self, ...best]); return depth.get(id); };
  const chain = walk(0, new Set()), list = [...groups.values()];
  if (chain.length >= HOPS) list.push({ level: 'atencao', rule: 'long-chain', text: `${chain.length} serviços em série esperam uns pelos outros. As latências somam e as falhas se multiplicam: veja o que pode virar evento.`, nodes: chain.map(n => ({ id: n.id, name: n.name })) });
  if (design.nodes.filter(n => cat(n) === 'compute').length >= 4 && !design.nodes.some(n => n.type === 'observability')) list.push({ level: 'ideia', rule: 'no-observability', text: 'Vários serviços e nenhuma observabilidade no desenho. Sem trace distribuído, achar onde um pedido parou é adivinhação.', nodes: [] });
  return list.sort((a, b) => (a.level === b.level ? b.nodes.length - a.nodes.length : a.level === 'atencao' ? -1 : 1));
}

// Dica para a ligação selecionada.
export function edgeHint(design, edge) {
  const from = design.nodes.find(n => n.id === edge.from), to = design.nodes.find(n => n.id === edge.to);
  if (from && consumes(from)) return 'Quem consome a fila trabalha no próprio ritmo. Se ficar para trás, a fila cresce e o atraso aumenta.';
  if (to && consumes(to)) return 'Publicar é rápido: quem publica não espera o processamento. Em troca, o resultado chega depois.';
  if (edge.async) return 'Quem chama não espera a resposta. Decida como saber se deu errado: log, nova tentativa ou aviso.';
  if (edge.ratio > 100) return `Cada pedido gera ${+(edge.ratio / 100).toFixed(1)} chamadas. Uma busca em lote corta a latência e a carga do destino.`;
  if (to && external(to)) return 'Chamada síncrona a um parceiro: a sua disponibilidade passa a depender da dele.';
  if (to && cat(to) === 'cache') return 'No padrão cache-aside, a aplicação lê o cache e só vai ao banco quando falta.';
  return 'Chamada síncrona: a latência do destino soma na de quem chama, e a falha também sobe.';
}
export function hintsMarkdown(title, list) {
  return [`# Dicas para ${title || 'o desenho'}`, '', ...(list.length ? list.map(h => `- ${h.level === 'atencao' ? '⚠️' : '💡'} ${h.text}${h.nodes.length ? ` _(${names(h.nodes)})_` : ''}`) : ['Nenhuma dica para este desenho.']), ''].join('\n');
}
