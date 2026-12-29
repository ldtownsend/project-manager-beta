import { CHAT_IMAGE_MAX_BASE64, CHAT_IMAGE_MAX_COUNT, CHAT_IMAGE_TYPES, type ChatImage } from '../shared/api'

/** Refuses images Claude won't take, before they are sent. */
export function checkImages(images: unknown): asserts images is ChatImage[] {
  if (!Array.isArray(images)) throw new Error('The images must be a list.')
  if (images.length > CHAT_IMAGE_MAX_COUNT) throw new Error(`A message can carry at most ${CHAT_IMAGE_MAX_COUNT} images.`)
  for (const image of images as Partial<ChatImage>[]) {
    if (!image || !(CHAT_IMAGE_TYPES as readonly unknown[]).includes(image.mediaType)) throw new Error('Claude reads PNG, JPEG, GIF and WebP images only.')
    if (typeof image.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) throw new Error('An image isn’t valid base64.')
    if (image.data.length > CHAT_IMAGE_MAX_BASE64) throw new Error('An image is over the 5 MB Claude takes.')
  }
}
