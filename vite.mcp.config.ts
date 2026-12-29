import { builtinModules } from 'node:module'
import { defineConfig } from 'vite'

/** One file with everything in it: it runs in the Node.js of another app. */
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: 'src/mcp/index.ts',
    outDir: 'dist/mcp',
    target: 'node20',
    minify: true,
    rollupOptions: {
      external: [...builtinModules, /^node:/],
      output: { entryFileNames: 'server.mjs' },
    },
  },
})
