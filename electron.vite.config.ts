import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

const PRODUCTION_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'none'; media-src vopi-recording:; base-uri 'none'; form-action 'none'"
const DEVELOPMENT_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws:; " +
  'media-src vopi-recording:'

function contentSecurityPolicy(): Plugin {
  let policy = PRODUCTION_CSP
  return {
    name: 'vopishield-csp',
    configResolved({ command }) {
      if (command === 'serve') policy = DEVELOPMENT_CSP
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('%VOPI_CSP%', policy),
    },
  }
}

export default defineConfig({
  main: {
    build: {
      outDir: 'dist/main',
      rollupOptions: { input: { index: 'src/main/index.ts' } },
    },
  },
  preload: {
    build: {
      outDir: 'dist/preload',
      rollupOptions: {
        input: { index: 'src/preload/index.ts' },
        // Sandboxed preload scripts must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react(), contentSecurityPolicy()],
    build: {
      outDir: 'dist/renderer',
      rollupOptions: { input: 'src/renderer/index.html' },
    },
  },
})
