import { CHAT_IMAGE_MAX_BASE64, CHAT_IMAGE_TYPES, type ChatImage, type ChatImageType } from '../../../shared/api'

/** Longer edges are scaled down to this: Claude shrinks bigger images anyway, and a Retina screenshot can be over its 5 MB. */
const MAX_EDGE = 2000

/** The image files in a paste or drop. */
export function imageFiles(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'))
}

/**
 * An image as Claude takes it: a type it reads, no edge over MAX_EDGE, and under 5 MB.
 * Anything else is redrawn, as PNG, or as JPEG if PNG is still too big.
 */
export async function toChatImage(file: Blob): Promise<ChatImage> {
  const type = CHAT_IMAGE_TYPES.find((t) => t === file.type)
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('That image can’t be read.')
  })
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  if (type && scale === 1 && base64Length(file.size) <= CHAT_IMAGE_MAX_BASE64) {
    bitmap.close()
    return { mediaType: type, data: await base64(file) }
  }
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  for (const [mediaType, quality] of [['image/png', undefined], ['image/jpeg', 0.85]] as [ChatImageType, number | undefined][]) {
    const blob = await canvas.convertToBlob({ type: mediaType, quality })
    if (base64Length(blob.size) <= CHAT_IMAGE_MAX_BASE64) return { mediaType, data: await base64(blob) }
  }
  throw new Error('That image is too big to send, even scaled down.')
}

/** The image as a `data:` URL, for showing it. */
export function imageUrl(image: ChatImage): string {
  return `data:${image.mediaType};base64,${image.data}`
}

function base64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
