import type { DesktopApi } from '../../shared/api'
import { loadImage, saveImage } from '../images'
import type { WindowContext } from './context'

export function imagesApi({ root }: WindowContext): DesktopApi['images'] {
  return {
    save: (notePath, bytes, mimeType) => saveImage(root(), notePath, bytes, mimeType),
    load: (notePath, link) => loadImage(root(), notePath, link),
  }
}
