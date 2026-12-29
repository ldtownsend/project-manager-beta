import { contextBridge } from 'electron'
import { installChromeObject } from '../shared/chromeObject'

/**
 * The Browser Tabs' preload (Work Item 249), registered on their session by
 * `wireBrowserIdentity`, so it runs in every page and frame there before the
 * page's own scripts. It gives the page nothing of the app's: its one job is
 * to fill in `window.chrome` as desktop Chrome has it.
 */
contextBridge.executeInMainWorld({ func: installChromeObject })
