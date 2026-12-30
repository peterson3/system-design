export default {
  id: 'serverless-api', icon: 'λ', title: 'API Serverless', cat: 'Fundamentos', level: 'Básico',
  desc: 'Sem servidores para administrar: gateway, funções e banco gerenciado, pagando por uso.',
  load: { rps: 300, users: 50000, burst: 20, readPct: 75, p99: 900 },
  nodes: [
    ['cdn', 'cdn', 1, 1, 'CDN', { cacheHit: 40 }], ['gw', 'apigateway', 2, 1], ['auth', 'auth', 3, 0, 'Cognito / Entra ID'],
    ['fn', 'serverless', 3, 1, 'Funções HTTP'], ['db', 'nosql', 4, 0, 'DynamoDB', { shards: 2 }],
    ['sqs', 'sqs', 4, 2, 'SQS'], ['fn2', 'serverless', 5, 2, 'Função assíncrona', { concurrency: 200 }], ['s3', 's3', 6, 2, 'Relatórios (S3)', { sizeGB: 200 }],
  ],
  edges: [['in', 'cdn'], ['cdn', 'gw'], ['gw', 'auth', { ratio: 20 }], ['gw', 'fn'], ['fn', 'db'], ['fn', 'sqs', { traffic: 'write', async: true }], ['sqs', 'fn2'], ['fn2', 's3']],
  notes: ['Custo quase zero quando ociosa, porém proporcional ao tráfego.', 'O cold start domina o P99.'],
  tries: ['Provisione 1 instância nas Funções HTTP e compare o P99.', 'Reduza a concorrência máxima para 20 e dispare uma rajada.'],
};
