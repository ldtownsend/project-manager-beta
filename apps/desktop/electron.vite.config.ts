import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { cp, readFile } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

/** Where canvases find Excalidraw's fonts; the renderer points `window.EXCALIDRAW_ASSET_PATH` here. */
const EXCALIDRAW_ASSETS = 'excalidraw-assets'

/**
 * Serves Excalidraw's hand-drawn fonts from the app instead of its CDN, so
 * canvases work offline (#6): copied into the build, and served by the dev
 * server under the same path.
 */
function excalidrawFonts(): Plugin {
  const fonts = fileURLToPath(new URL('./node_modules/@excalidraw/excalidraw/dist/prod/fonts', import.meta.url))
  let outDir = ''
  return {
    name: 'excalidraw-fonts',
    configResolved(config) {
      outDir = config.build.outDir
    },
    configureServer(server) {
      server.middlewares.use(`/${EXCALIDRAW_ASSETS}/fonts`, (req, res, next) => {
        const file = normalize(join(fonts, decodeURIComponent((req.url ?? '').split('?')[0] ?? '')))
        if (!file.startsWith(fonts + sep)) return next()
        readFile(file).then(
          (bytes) => {
            res.setHeader('Content-Type', 'font/woff2')
            res.end(bytes)
          },
          () => next(),
        )
      })
    },
    async writeBundle() {
      await cp(fonts, join(outDir, EXCALIDRAW_ASSETS, 'fonts'), { recursive: true })
    },
  }
}

export default defineConfig({
  main: {},
  // Two preloads: the app's windows (`index`), and the pages in Browser Tabs (`browserPage`, Work Item 249).
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: fileURLToPath(new URL('./src/preload/index.ts', import.meta.url)),
          browserPage: fileURLToPath(new URL('./src/preload/browserPage.ts', import.meta.url)),
        },
      },
    },
  },
  renderer: {
    plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss(), excalidrawFonts()],
    resolve: {
      // The grid (@ironcalc/workbook) runs on @ironcalc/wasm; the app gives it @ironcalc/wasm-xlsx, the same engine
      // plus .xlsx import and export, so only one ~2.5 MB WASM ships and grid and app share one engine (ADR 0003).
      alias: [{ find: /^@ironcalc\/wasm$/, replacement: fileURLToPath(new URL('./node_modules/@ironcalc/wasm-xlsx/wasm.js', import.meta.url)) }],
    },
  },
})
