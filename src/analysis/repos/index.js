// Análises prontas mostradas na biblioteca. Para acrescentar uma, gere o JSON com tools/example-repo.mjs.
import sample from '../sample.json';

const files = import.meta.glob('./*.json', { eager: true, import: 'default' });
sample.origin ??= { id: 'orders', title: 'Orders', desc: 'Projeto de demonstração com os 3 repositórios (código, config e testes de carga) e problemas plantados de propósito.', license: 'deste projeto' };
export const REPOS = [sample, ...Object.values(files)];
