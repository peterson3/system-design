import { COMP_DEFS } from '../components/index.js';
import { on, state } from '../state.js';
import { $, esc, formatNum } from './dom.js';

const b = c => `<b>${esc(c.name)}</b>`;

function advise() {
  const cs = state.components, of = (...cats) => cs.filter(c => cats.includes(COMP_DEFS[c.type].cat)), has = (...types) => cs.some(c => types.includes(c.type));
  if (!cs.length) return ['Adicione componentes ao canvas para receber sugestões de arquitetura.'];
  const msgs = [], L = state.load, r = state.running ? state.result : null;
  if (r) {
    const m = r.bottleneck?.metrics;
    if (m?.load > 100) msgs.push(`🔴 ${b(r.bottleneck)} está em ${Math.round(m.load)}% da capacidade. ${'instances' in r.bottleneck.config ? 'Adicione instâncias' : 'Escale o componente'} ou reduza a carga que chega nele.`);
    else if (m?.load > 80) msgs.push(`🟠 ${b(r.bottleneck)} está em ${Math.round(m.load)}%: sem folga para rajadas.`);
    const down = cs.filter(c => c.config.health === 'down');
    if (down.length) msgs.push(`🔴 Fora do ar: ${down.map(b).join(', ')}.`);
    if (r.p99 > L.p99) msgs.push(`⏱ O P99 está acima da meta de ${L.p99} ms. Procure a maior latência no caminho síncrono e veja se ela pode ir para uma fila.`);
    if (r.availability < L.slo && !down.length) msgs.push(`🛟 A disponibilidade (${r.availability.toFixed(2)}%) está abaixo do SLO de ${L.slo}%. Dê redundância aos componentes com um só nó.`);
    const queue = cs.filter(c => c.type === 'rabbitmq' && c.metrics);
    const dropped = queue.filter(c => c.metrics.discarded > c.metrics.rps * 0.005), dup = queue.filter(c => c.metrics.duplicated > 0);
    if (dropped.length) msgs.push(`🐰 ${dropped.map(c => `${b(c)} perde ${formatNum(c.metrics.discarded)} mensagens/s que falham`).join('; ')}. Ligue o retry com espera, a DLQ e, para falhas na publicação, o outbox.`);
    if (queue.some(c => c.config.onFail === 'requeue' && c.metrics.retried > c.metrics.rps * 0.3)) msgs.push('🐰 Mensagens com falha voltam na hora e ocupam o consumidor. Prefira retry com espera e uma DLQ no fim.');
    if (dup.length) msgs.push(`🐰 ${dup.map(b).join(', ')}: mensagens repetidas são processadas em dobro. Torne o consumidor idempotente.`);
    if (r.backlog > r.rps * 5) msgs.push('📨 Há filas acumulando: os consumidores não acompanham a entrada.');
  }
  const connected = new Set(state.edges.map(e => e.to)), loose = cs.filter(c => !connected.has(c.id));
  if (loose.length) msgs.push(`🔌 Sem conexão de entrada: ${loose.map(b).join(', ')}.`);
  const dbs = of('sql', 'nosql'), single = [...of('compute'), ...dbs].filter(c => (c.config.instances ?? 1) <= 1 && !c.config.replicas && !c.config.autoscale && c.type !== 'serverless' && c.type !== 'nosql');
  const scans = cs.filter(c => c.type === 'dbquery' && c.config.access === 'scan' && c.config.rows >= 1e5);
  if (scans.length) msgs.push(`🧾 Varredura de tabela grande: ${scans.slice(0, 3).map(b).join(', ')}${scans.length > 3 ? ` e mais ${scans.length - 3}` : ''}. Um índice adequado muda a ordem de grandeza.`);
  const loops = cs.filter(c => c.config.executions > 1 && !c.config.parallelRuns);
  if (loops.length) msgs.push(`🔂 Chamada repetida em laço (N+1): ${loops.slice(0, 3).map(b).join(', ')}.`);
  const locks = cs.filter(c => c.config.lock && c.config.lock !== 'none' && c.metrics?.load > 80);
  if (r && locks.length) msgs.push(`🔒 O lock limita ${locks.map(b).join(', ')}: mais pods ou CPU não ajudam enquanto ele for global.`);
  if (single.length) msgs.push(`🛟 Nó único: ${single.slice(0, 4).map(b).join(', ')}${single.length > 4 ? ` e mais ${single.length - 4}` : ''}. Uma falha derruba a função inteira.`);
  if (dbs.length && !of('cache').length && L.readPct >= 60) msgs.push('💾 Com muita leitura, um <b>cache</b> aliviaria o banco de dados.');
  if (L.rps > 500 && !has('cdn') && L.readPct > 50) msgs.push('🌐 Com esse volume de leitura, uma <b>CDN</b> reduziria a carga na origem.');
  if (cs.some(c => ['apiserver', 'microservice'].includes(c.type) && c.config.instances > 1) && !has('lb', 'apigateway', 'proxy', 'mesh')) msgs.push('⚖️ Há várias instâncias sem <b>Load Balancer</b> na frente.');
  if (has('worker') && !of('msg').length) msgs.push('📨 Coloque uma <b>fila</b> antes dos Workers para absorver picos.');
  if (cs.some(c => c.config.retries > 0 && !c.config.breaker)) msgs.push('🔁 Há retries sem <b>circuit breaker</b>: risco de retry storm.');
  return msgs.length ? msgs : [r ? '✅ Nenhum problema evidente nesta carga. Tente uma rajada ou derrube um componente.' : '✅ Estrutura equilibrada. Simule para encontrar os gargalos.'];
}

export function initRecommendations() {
  const update = () => { const html = advise().join('<br><br>'), el = $('recommendations'); if (el.dataset.last !== html) { el.innerHTML = html; el.dataset.last = html; } };
  ['graph', 'load', 'run', 'tick'].forEach(e => on(e, update));
}
