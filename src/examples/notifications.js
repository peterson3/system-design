import { READ, ASYNC } from './traffic.js';

export default {
  id: 'notifications', icon: '🔔', title: 'Sistema de notificações', cat: 'Tempo real & IoT', level: 'Intermediário',
  desc: 'Uma API recebe eventos e distribui por push, e-mail e SMS, com fila isolada por canal.',
  load: { rps: 1500, users: 10000000, burst: 6, readPct: 10, p99: 200 },
  nodes: [
    ['gw', 'apigateway', 1, 1], ['svc', 'microservice', 2, 1, 'Notification API', { instances: 6 }], ['pref', 'redis', 3, 0, 'Preferências', { cacheHit: 95 }], ['db', 'mongodb', 4, 0, 'Templates e perfis'],
    ['topic', 'pubsub', 3, 2, 'Tópico de eventos'], ['wpush', 'worker', 4, 1, 'Worker push', { instances: 6 }], ['wmail', 'worker', 4, 2, 'Worker e-mail', { instances: 3 }], ['wsms', 'worker', 4, 3, 'Worker SMS'],
    ['push', 'notification', 5, 1, 'FCM / APNs'], ['mail', 'notification', 5, 2, 'E-mail', { channel: 'email' }], ['sms', 'notification', 5, 3, 'SMS', { channel: 'sms' }],
  ],
  edges: [['in', 'gw'], ['gw', 'svc'], ['svc', 'pref'], ['pref', 'db', READ], ['svc', 'topic', ASYNC], ['topic', 'wpush'], ['topic', 'wmail', { ratio: 40 }], ['topic', 'wsms', { ratio: 5 }], ['wpush', 'push'], ['wmail', 'mail'], ['wsms', 'sms']],
  notes: ['Um worker por canal: SMS lento não atrasa o push.', 'O SMS tem pouco volume e quase todo o custo.'],
  tries: ['Derrube o Worker SMS: só a fila daquele canal cresce.', 'Dispare a rajada e veja o Pub/Sub amortecer o pico.'],
};
