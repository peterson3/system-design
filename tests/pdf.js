// PDF mínimo para os testes. pages: [[[texto, tamanho?], …], …]
export function makePdf(pages) {
  const esc = s => [...s].map(c => (/[()\\]/.test(c) ? `\\${c}` : c.charCodeAt(0) > 126 ? `\\${c.charCodeAt(0).toString(8)}` : c)).join(''), objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'];
  for (const lines of pages) { let y = 760; const body = lines.map(([t, size = 10]) => { y -= size * 1.6; return `BT /F1 ${size} Tf 40 ${y} Td (${esc(t)}) Tj ET`; }).join('\n'); objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${objs.length + 2} 0 R>>`, `<</Length ${body.length}>>stream\n${body}\nendstream`); }
  let out = '%PDF-1.4\n'; const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}
const fill = 'This paragraph is only here to give the page a realistic amount of body text.';
export const BOOK = [
  [['Reliable messaging', 20], ['The transactional outbox stores the event in the same database transaction as the data.'], ['With an outbox, a relay publishes the event later, so a crash between the two never loses it.'], [fill], ['12']],
  [['Stability patterns', 20], ['A circuit breaker stops calling a remote service that keeps failing. When the circuit breaker is'], ['open, calls fail fast, and retries with exponential backoff no longer overload the service.'], [fill], ['13']],
  [['Contents', 20], ['Outbox ........ 12'], ['Outbox relay ........ 13'], ['Circuit breaker ........ 14'], ['Outbox and more outbox ........ 15']],
  [['Índices no banco', 20], ['Sem um índice, o banco faz a leitura completa da tabela. Um índice que cobre o filtro evita ler'], ['todas as linhas, e o plano de execução mostra se o índice foi mesmo usado pela consulta.'], [fill], ['14']],
];
