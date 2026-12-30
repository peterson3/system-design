import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// O build gera um único dist/index.html, que abre com duplo clique.
export default defineConfig({ plugins: [viteSingleFile()] });
