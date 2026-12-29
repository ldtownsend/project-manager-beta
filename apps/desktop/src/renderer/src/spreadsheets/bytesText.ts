/**
 * An .xlsx's bytes as the text its tab compares, to tell the app's own write
 * from an outside change (Work Item 80): one character per byte, so two files
 * are the same text only if they are the same bytes. (WHATWG's latin1 is
 * windows-1252, which still maps each of the 256 bytes to its own character.)
 */
export function bytesText(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes)
}
