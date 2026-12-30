import { defineConfig } from 'vite';

// Servidor MCP em um arquivo só: dist/mcp.mjs roda com node, sem node_modules.
export default defineConfig({
  ssr: { noExternal: true },
  build: { ssr: 'src/mcp/server.js', target: 'node20', emptyOutDir: false, rollupOptions: { output: { entryFileNames: 'mcp.mjs', codeSplitting: false } } },
});
