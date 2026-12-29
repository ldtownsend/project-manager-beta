import type { DesktopBridge } from '../../shared/api'

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      /** Electron's `<webview>`, a Browser Tab's page (Work Item 29). Its element type is Electron's `WebviewTag`. */
      webview: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string
        partition?: string
        allowpopups?: boolean
      }
    }
  }
}

declare global {
  interface Window {
    /** The typed preload API: the renderer's only way to the main process. */
    desktop: DesktopBridge
    /** Where Excalidraw loads its fonts from: the app's own copy, so canvases work offline. */
    EXCALIDRAW_ASSET_PATH?: string | string[]
  }
}
