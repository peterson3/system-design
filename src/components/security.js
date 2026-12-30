// Segurança & Observabilidade
import { define } from './define.js';
import { bool, instances, num, pct, resilience, sel } from './params.js';

export default [
  define('sec', 'auth', '🔑', 'Auth / OAuth', 'JWT, SSO, RBAC', { capacity: 2000, latency: 30, cost: 80, avail: 99.95 }, [
    instances(),
    sel('token', 'Token', 'jwt', [['jwt', 'JWT (stateless)'], ['opaque', 'Opaco (consulta)', { lat: 1.6, cap: 0.6 }]]),
    sel('hash', 'Hash de senha', 'none', [['none', 'Só valida token'], ['bcrypt', 'bcrypt 12', { addLat: 200, cap: 0.05 }], ['argon2', 'Argon2id', { addLat: 100, cap: 0.08 }]]),
    pct('mfa', 'Logins com MFA', 0, v => ({ addLat: v * 0.5, addCost: v })),
    ...resilience(),
  ]),
  define('sec', 'vault', '🔐', 'Secrets / KMS', 'Vault, Key Vault', { capacity: 5000, latency: 8, cost: 60, avail: 99.99 }, [
    instances(),
    pct('clientCache', 'Cache no cliente', 0, v => ({ cap: 1 / (1 - Math.min(v, 99) / 100), lat: 1 - v / 100 * 0.95 })),
    bool('hsm', 'HSM dedicado', false, { addLat: 5, cap: 0.5, addCost: 1100 }),
  ]),
  define('sec', 'observability', '📊', 'Observabilidade', 'Métricas, logs, traces', { capacity: 100000, latency: 2, cost: 150 }, [
    instances(),
    pct('sampling', 'Amostragem', 100, v => ({ cap: 100 / Math.max(v, 1), perM: v * 0.002 }), { min: 1 }),
    num('retention', 'Retenção', 15, 'dias', v => ({ addCost: v * 4 })),
  ]),
];
