// Conceitos de system design em português e inglês: o livro costuma estar em um idioma e o desenho em outro.
// Cada conceito é buscado como se fosse uma palavra só, com qualquer um dos seus nomes.
export const CONCEPTS = {
  outbox: ['outbox', 'transactional outbox', 'transaction log tailing', 'change data capture', 'cdc'],
  saga: ['saga', 'compensating transaction', 'compensatable transaction', 'transacao de compensacao', 'transacao compensatoria'],
  transacao: ['distributed transaction', 'transacao distribuida', 'two phase commit', 'commit em duas fases', '2pc', 'atomic commit', 'dual write', 'escrita dupla'],
  consistencia: ['eventual consistency', 'consistencia eventual', 'eventually consistent', 'strong consistency', 'consistencia forte', 'linearizability', 'linearizable'],
  idempotencia: ['idempotent', 'idempotency', 'idempotence', 'idempotente', 'idempotencia', 'deduplication', 'deduplicacao', 'duplicate message', 'mensagem duplicada', 'exactly once'],
  entrega: ['at least once', 'pelo menos uma vez', 'at most once', 'no maximo uma vez', 'delivery guarantee', 'garantia de entrega', 'message loss', 'perda de mensagem'],
  dlq: ['dead letter', 'dead letter queue', 'dlq', 'poison message', 'mensagem venenosa', 'fila de mensagens mortas'],
  fila: ['message queue', 'fila de mensagens', 'message broker', 'broker de mensagens', 'message bus', 'event bus', 'barramento de eventos', 'rabbitmq', 'service bus'],
  assincrono: ['asynchronous communication', 'comunicacao assincrona', 'asynchronous message', 'asynchronous messaging', 'mensagem assincrona', 'event driven', 'orientado a eventos', 'orientada a eventos', 'publish subscribe', 'pub sub'],
  sincrono: ['synchronous communication', 'comunicacao sincrona', 'synchronous call', 'chamada sincrona', 'synchronous http', 'chain of http', 'request chain', 'direct http', 'temporal coupling', 'acoplamento temporal'],
  atraso: ['consumer lag', 'backpressure', 'back pressure', 'contrapressao', 'queue length', 'tamanho da fila', 'slow consumer', 'consumidor lento'],
  kafka: ['kafka', 'commit log', 'log based message', 'partitioned log', 'consumer group', 'in sync replica'],
  breaker: ['circuit breaker', 'disjuntor', 'bulkhead', 'cascading failure', 'falha em cascata', 'fail fast'],
  retry: ['retry', 'retentativa', 'nova tentativa', 'exponential backoff', 'backoff', 'recuo exponencial', 'jitter', 'retry storm', 'polly'],
  timeout: ['timeout', 'time out', 'tempo limite', 'deadline', 'unbounded delay'],
  resiliencia: ['resiliency', 'resilience', 'resilient', 'resiliencia', 'partial failure', 'falha parcial', 'fault tolerance', 'fault tolerant', 'tolerancia a falhas'],
  disponibilidade: ['high availability', 'alta disponibilidade', 'single point of failure', 'ponto unico de falha', 'failover', 'redundancy', 'redundancia'],
  replica: ['read replica', 'replica de leitura', 'leader based replication', 'replication lag', 'replication', 'replicacao', 'follower', 'quorum'],
  particao: ['partitioning', 'particionamento', 'sharding', 'shard', 'hot spot', 'hot key', 'chave quente', 'skewed', 'partition key', 'chave de particao'],
  banco: ['database per service', 'banco por servico', 'shared database', 'banco compartilhado', 'data sovereignty', 'own database', 'polyglot persistence', 'integration database'],
  indice: ['index', 'indice', 'b tree', 'full table scan', 'table scan', 'query optimizer', 'otimizador de consultas', 'execution plan', 'plano de execucao', 'secondary index'],
  nmais1: ['n 1 query', 'n 1 problem', 'n 1 select', 'lazy loading', 'carregamento tardio', 'round trip', 'chatty', 'eager loading', 'batching', 'dataloader'],
  paginacao: ['pagination', 'paginacao', 'paging', 'result set', 'conjunto de resultados'],
  cache: ['cache', 'caching', 'redis', 'cache aside', 'cache invalidation', 'invalidacao de cache', 'cache miss', 'write through', 'write back', 'distributed cache', 'cache distribuido'],
  memoria: ['buffer pool', 'working set', 'fit in memory', 'fits in memory', 'cabe na memoria', 'page cache', 'memory pressure', 'pressao de memoria'],
  lock: ['lock', 'locking', 'bloqueio', 'deadlock', 'optimistic concurrency', 'concorrencia otimista', 'pessimistic concurrency', 'two phase locking', 'lease', 'mutual exclusion'],
  isolamento: ['isolation level', 'nivel de isolamento', 'snapshot isolation', 'read committed', 'serializable', 'race condition', 'condicao de corrida', 'lost update'],
  threads: ['thread pool', 'async await', 'asynchronous programming', 'programacao assincrona', 'blocking call', 'chamada bloqueante', 'thread starvation', 'blocked thread'],
  conexoes: ['connection pool', 'pool de conexoes', 'connection pooling', 'max connections', 'open connection'],
  escala: ['scalability', 'escalabilidade', 'horizontal scaling', 'escala horizontal', 'scale out', 'scaling out', 'autoscaling', 'autoscale', 'escalonamento automatico', 'elastic'],
  balanceador: ['load balancer', 'balanceador de carga', 'load balancing', 'balanceamento de carga', 'reverse proxy', 'proxy reverso'],
  sessao: ['sticky session', 'session affinity', 'afinidade de sessao', 'session state', 'estado de sessao', 'stateless', 'sem estado'],
  gateway: ['api gateway', 'gateway routing', 'backend for frontend', 'bff', 'gateway aggregation'],
  microsservico: ['microservice', 'microsservico', 'bounded context', 'contexto delimitado', 'service boundary', 'monolith', 'monolito', 'loosely coupled', 'loose coupling', 'baixo acoplamento'],
  latencia: ['percentile', 'percentil', 'tail latency', 'response time', 'tempo de resposta', 'latency', 'latencia', 'p99', 'throughput', 'vazao'],
  capacidade: ['load test', 'teste de carga', 'capacity planning', 'planejamento de capacidade', 'bottleneck', 'gargalo', 'queueing delay', 'utilization'],
  observabilidade: ['observability', 'observabilidade', 'distributed tracing', 'rastreamento distribuido', 'correlation id', 'health check', 'verificacao de integridade', 'monitoring', 'monitoramento', 'structured logging', 'telemetry', 'telemetria'],
  cqrs: ['cqrs', 'command query responsibility segregation', 'read model', 'modelo de leitura', 'materialized view', 'visao materializada', 'event sourcing', 'denormalization'],
  lote: ['batch processing', 'processamento em lote', 'batch job', 'job scheduler', 'agendador', 'cron job', 'leader election', 'eleicao de lider'],
  seguranca: ['authentication', 'autenticacao', 'authorization', 'autorizacao', 'access token', 'jwt', 'oauth', 'secret management', 'gestao de segredos', 'openid connect'],
  arquivos: ['object storage', 'blob storage', 'armazenamento de objetos', 'presigned url', 'valet key', 'chunked upload', 'content delivery network', 'cdn'],
  serverless: ['serverless', 'azure functions', 'aws lambda', 'function as a service', 'cold start', 'partida a frio'],
  nosql: ['nosql', 'document database', 'banco de documentos', 'key value store', 'chave valor', 'wide column', 'cosmos db', 'mongodb', 'cassandra'],
  busca: ['full text search', 'busca textual', 'inverted index', 'indice invertido', 'elasticsearch', 'lucene'],
  ia: ['embedding', 'vector database', 'banco vetorial', 'retrieval augmented generation', 'large language model', 'vector search'],
};

export const CONCEPT_LABELS = { latencia: 'latência e percentis', indice: 'índices', cache: 'cache', kafka: 'log de eventos', fila: 'filas de mensagens', gateway: 'API gateway', balanceador: 'balanceamento de carga', serverless: 'serverless', lote: 'processamento em lote', observabilidade: 'observabilidade', escala: 'escalabilidade', threads: 'threads e chamadas assíncronas', nosql: 'NoSQL', arquivos: 'armazenamento de arquivos', ia: 'IA e busca vetorial', seguranca: 'segurança', breaker: 'circuit breaker' };

// O que olhar em cada regra das dicas: a dimensão da avaliação e os conceitos. O primeiro conceito precisa aparecer no trecho.
export const DIMENSIONS = { desempenho: 'Desempenho', falhas: 'Disponibilidade e falhas', dados: 'Consistência dos dados', escala: 'Escala e custo', operacao: 'Operação', codigo: 'Código' };
export const RULE_TOPICS = {
  'sync-external': ['falhas', 'sincrono', 'assincrono', 'breaker'], 'dual-write': ['dados', 'transacao', 'outbox', 'consistencia'], outbox: ['dados', 'outbox', 'transacao'], 'shared-db': ['escala', 'banco', 'microsservico'],
  'single-db': ['falhas', 'disponibilidade', 'replica'], 'replica-write': ['escala', 'replica', 'particao'], 'hot-set': ['desempenho', 'memoria', 'cache'], 'cache-only': ['dados', 'cache', 'disponibilidade'], 'cache-write': ['desempenho', 'cache', 'latencia'], 'write-back': ['dados', 'cache', 'entrega'],
  'no-consumer': ['operacao', 'fila', 'atraso'], 'no-dlq': ['falhas', 'dlq', 'retry'], 'at-least-once': ['dados', 'idempotencia', 'entrega'], 'at-most-once': ['dados', 'entrega', 'idempotencia'], 'kafka-acks': ['dados', 'kafka', 'replica'], 'low-rf': ['falhas', 'replica', 'disponibilidade'],
  'retry-storm': ['falhas', 'breaker', 'retry'], 'timeout-order': ['falhas', 'timeout', 'retry'], sticky: ['escala', 'sessao', 'balanceador'], 'lb-one': ['falhas', 'balanceador', 'disponibilidade'], 'scale-db': ['escala', 'escala', 'conexoes'], lock: ['desempenho', 'lock', 'isolamento'], blocking: ['desempenho', 'threads', 'latencia'],
  scan: ['desempenho', 'indice', 'latencia'], 'n-plus-one': ['desempenho', 'nmais1', 'latencia'], 'big-result': ['desempenho', 'paginacao', 'latencia'], 'cache-post': ['dados', 'cache', 'idempotencia'], 'hot-key': ['escala', 'particao', 'cache'], 'lambda-sql': ['escala', 'conexoes', 'serverless'], dataloader: ['desempenho', 'nmais1', 'gateway'],
  'no-leader': ['falhas', 'lote', 'lock'], opaque: ['operacao', 'seguranca', 'disponibilidade'], sampling: ['operacao', 'observabilidade'], 'big-file': ['desempenho', 'arquivos', 'latencia'], orphan: ['operacao'], 'long-chain': ['falhas', 'sincrono', 'assincrono', 'latencia'], 'no-observability': ['operacao', 'observabilidade', 'microsservico'],
};
// Assunto de cada tipo ou categoria de componente, para o gargalo e para quando não há nada a apontar.
export const TYPE_TOPICS = {
  usecase: ['latencia', 'sincrono'], endpoint: ['latencia', 'threads'], dbquery: ['indice', 'nmais1'], redis: ['cache'], kafka: ['kafka', 'atraso'], rabbitmq: ['fila', 'atraso'], apigateway: ['gateway'], lb: ['balanceador'], serverless: ['serverless'], scheduler: ['lote'], observability: ['observabilidade'],
  client: ['latencia'], edge: ['balanceador', 'gateway'], compute: ['escala', 'capacidade'], dotnet: ['threads', 'latencia'], cache: ['cache'], msg: ['fila', 'atraso'], sql: ['indice', 'conexoes', 'replica'], nosql: ['nosql', 'particao'], data: ['arquivos'], ai: ['ia'], sec: ['seguranca', 'observabilidade'], ext: ['breaker', 'timeout'],
};
