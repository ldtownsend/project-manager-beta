import { resolve } from 'node:path'
import { defineConfig } from 'vite'

/**
 * Builds the T3 relay (Work Item 272) into `out/relay/tools-relay.mjs`: one
 * file with everything it imports, which T3 starts with the app's executable
 * run as Node. A packaged app must ship it unpacked, as a plain file (such as
 * electron-builder's `asarUnpack: out/relay/**`).
 * TODO: with packaging, `TOOLS_RELAY` (src/main/backend.ts) must then resolve
 * under `app.asar.unpacked`: `.replace('app.asar', 'app.asar.unpacked')`.
 */
export default defineConfig({
  root: __dirname,
  logLevel: 'warn',
  build: {
    ssr: true,
    target: 'node22',
    outDir: resolve(__dirname, 'out/relay'),
    emptyOutDir: true,
    minify: false,
    rolldownOptions: {
      input: { 'tools-relay': resolve(__dirname, 'src/relay/toolsRelay.ts') },
      output: { format: 'es', entryFileNames: '[name].mjs' },
    },
  },
  ssr: { noExternal: true },
})
