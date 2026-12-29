/** Quieter than this, a sample is silence: well under the quietest speech in either voice's audio. */
const SILENT = 0.002
/** How much of the silence after the last sound is kept, so a word's fading end is never cut. */
export const KEEP_AFTER_MS = 150
/** Less silence than this left at the end isn't worth ending early for. */
const WORTH_CUTTING_MS = 100

/**
 * Where a clip's speech ends, in seconds, when a long silence follows it
 * (Work Item 190): Azure Speech pads a short sentence's audio out to about
 * 1.9 s, so "Short one." ends with over a second of silence, which a read
 * otherwise sits through before the next sentence. Null when the clip has no
 * sound at all, or ends no more than a moment after its sound, as the local
 * voice's do; then it plays to its end.
 */
export function speechEnd(samples: Float32Array, sampleRate: number): number | null {
  let last = samples.length - 1
  while (last >= 0 && Math.abs(samples[last]!) < SILENT) last--
  if (last < 0) return null
  const end = (last + 1) / sampleRate + KEEP_AFTER_MS / 1000
  const length = samples.length / sampleRate
  return length - end >= WORTH_CUTTING_MS / 1000 ? end : null
}
