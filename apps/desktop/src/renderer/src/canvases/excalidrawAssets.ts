// Excalidraw's fonts come from the app, not its CDN, so canvases work offline
// (#6). The build copies them here (see electron.vite.config.ts). Imported by
// each lazy module that loads Excalidraw, before it measures or draws text.
window.EXCALIDRAW_ASSET_PATH = new URL('excalidraw-assets/', document.baseURI).href

/** Where Excalidraw falls back to for a font it can't find at the asset path. */
const EXCALIDRAW_CDN = 'https://esm.sh/'

/**
 * Drops the CDN from a FontFace's sources (Work Item 141). Excalidraw gives
 * each of its ~230 font faces the CDN as a last source after the asset path,
 * and Chromium checks every source against the page's Content Security
 * Policy as the face is made, loaded or not: so each face logged a refusal.
 * The fonts are all in the app, so the CDN source is never needed.
 */
function withoutCdnSources(source: string): string {
  return source
    .split(/,\s*(?=url\()/)
    .filter((part) => !part.trim().startsWith(`url(${EXCALIDRAW_CDN}`))
    .join(', ')
}

const BrowserFontFace = window.FontFace
window.FontFace = class extends BrowserFontFace {
  constructor(family: string, source: string | BufferSource, descriptors?: FontFaceDescriptors) {
    super(family, typeof source === 'string' ? withoutCdnSources(source) : source, descriptors)
  }
}
