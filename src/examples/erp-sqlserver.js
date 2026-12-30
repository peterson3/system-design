export default {
  id: 'erp-sqlserver', icon: '🏢', title: 'ERP corporativo com SQL Server', cat: 'Corporativo', level: 'Intermediário',
  desc: 'Ambiente Microsoft típico: IIS/.NET, SQL Server com Always On, relatórios em réplica e integração por fila.',
  load: { rps: 800, users: 15000, burst: 3, readPct: 70, p99: 400 },
  nodes: [
    ['waf', 'waf', 1, 1], ['lb', 'lb', 2, 1, 'Load Balancer', { sticky: true }],
    ['app', 'apiserver', 3, 1, 'IIS / ASP.NET', { instances: 3, cores: 8 }], ['ad', 'auth', 4, 0, 'Active Directory'],
    ['sql', 'sqlserver', 5, 1, 'SQL Server (AG)', { edition: 'enterprise', cores: 16, ramGB: 128, hotGB: 80, replicas: 2, commit: 'sync', isolation: 'rcsi', sizeGB: 2000 }],
    ['mq', 'rabbitmq', 4, 2, 'Integrações'], ['etl', 'etl', 5, 2, 'SSIS', { capacity: 500 }], ['dw', 'sqlserver', 6, 2, 'Data Warehouse', { columnstore: true, edition: 'enterprise' }],
    ['fs', 'fileserver', 4, 3, 'Anexos (SMB)'],
  ],
  edges: [['in', 'waf'], ['waf', 'lb'], ['lb', 'app'], ['app', 'ad', { ratio: 10 }], ['app', 'sql'], ['app', 'mq', { traffic: 'write', async: true }], ['mq', 'etl'], ['etl', 'dw'], ['app', 'fs', { ratio: 5 }]],
  notes: ['Commit síncrono no Availability Group evita perda de dados, com escrita mais lenta.', 'RCSI impede que relatórios bloqueiem transações.', 'A licença por núcleo pesa no custo: compare as edições.'],
  tries: ['Mude a edição para Standard: as réplicas deixam de somar leitura.', 'Mude para Express e veja os limites de núcleos e memória.', 'Troque o isolamento para Serializable e dispare a rajada.'],
};
