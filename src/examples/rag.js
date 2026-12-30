import { READ, WRITE, ASYNC } from './traffic.js';

export default {
  id: 'rag', icon: '🧠', title: 'Assistente com RAG', cat: 'Dados & IA', level: 'Intermediário',
  desc: 'Chat sobre documentos próprios: embeddings, busca vetorial e LLM, com indexação assíncrona.',
  load: { rps: 40, users: 50000, burst: 4, readPct: 95, p99: 2500 },
  nodes: [
    ['gw', 'apigateway', 1, 1, 'API Gateway', { rateLimit: 200 }], ['orq', 'microservice', 2, 0, 'Orquestrador', { timeout: 30000, retries: 1 }], ['cache', 'redis', 3, 0, 'Cache semântico', { cacheHit: 25 }],
    ['emb', 'inference', 4, 0, 'Embeddings'], ['vec', 'vectordb', 5, 0, 'Vector DB', { vectors: 10 }], ['llm', 'llm', 6, 0, 'LLM', { instances: 2 }],
    ['up', 'microservice', 2, 2, 'Upload de documentos'], ['s3', 's3', 3, 2, 'Documentos'], ['q', 'sqs', 3, 3, 'Fila de indexação'], ['idx', 'worker', 4, 3, 'Chunking'], ['emb2', 'inference', 5, 3, 'Embeddings (lote)', { batch: 32 }], ['vecw', 'vectordb', 6, 3, 'Vector DB (escrita)'],
  ],
  edges: [['in', 'gw'], ['gw', 'orq', READ], ['gw', 'up', WRITE], ['orq', 'cache'], ['cache', 'emb'], ['emb', 'vec'], ['vec', 'llm'], ['up', 's3'], ['up', 'q', ASYNC], ['q', 'idx'], ['idx', 'emb2', { ratio: 2000 }], ['emb2', 'vecw']],
  notes: ['O LLM domina custo e latência: cada acerto do cache semântico evita a chamada inteira.', 'Um documento gera muitos trechos (aqui, 20), por isso a indexação é assíncrona.'],
  tries: ['Desligue o Streaming do LLM e compare o P99.', 'Dobre os tokens de entrada (mais contexto) e veja o custo.', 'Suba o cache semântico para 60%.'],
};
