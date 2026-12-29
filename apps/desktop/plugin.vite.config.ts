import { resolve } from 'node:path'
import { defineConfig } from 'vite'

/**
 * Builds the app plugin's scripts (its check hook, its tools' MCP server and its
 * Azure DevOps Work Item command) into `plugin/dist`, each bundled with everything it imports, so Claude Code
 * can run them from the plugin folder with plain Node, the app running or not.
 * They run the Workspace core's own code (src/shared, src/main),
 * not a copy.
 */
export default defineConfig({
  root: __dirname,
  logLevel: 'warn',
  build: {
    ssr: true,
    target: 'node22',
    outDir: resolve(__dirname, 'plugin/dist'),
    emptyOutDir: true,
    minify: false,
    rolldownOptions: {
      input: {
        'check-work-item': resolve(__dirname, 'src/plugin/checkWorkItemHook.ts'),
        'app-tools': resolve(__dirname, 'src/plugin/appToolsServer.ts'),
        'ado-work-item': resolve(__dirname, 'src/plugin/adoWorkItemCli.ts'),
      },
      output: {
        format: 'es',
        entryFileNames: '[name].mjs',
        chunkFileNames: 'chunks/[name]-[hash].mjs',
      },
    },
  },
  ssr: { noExternal: true },
})
