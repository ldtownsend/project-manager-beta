import { useEffect, useState } from 'react'
import type { ReadAloudSettings, VoicesResult } from '../../../shared/readAloud'

/**
 * Read aloud's settings (Work Item 152), kept current as any window's
 * Settings view changes them (`readAloud.changed`), and the voices Azure
 * offers while it is connected. Both null until the first answer.
 */
export function useReadAloud(): { settings: ReadAloudSettings | null; voices: VoicesResult | null; changed: (settings: ReadAloudSettings) => void } {
  const [settings, setSettings] = useState<ReadAloudSettings | null>(null)
  const [voices, setVoices] = useState<VoicesResult | null>(null)
  useEffect(() => {
    let current = true
    window.desktop.readAloud.settings().then((loaded) => current && setSettings(loaded), () => {})
    const stop = window.desktop.on('readAloud.changed', setSettings)
    return () => {
      current = false
      stop()
    }
  }, [])
  // The voices belong to a region, so they are asked for again when it changes.
  const region = settings?.azure?.region ?? null
  useEffect(() => {
    setVoices(null)
    if (region === null) return
    let current = true
    window.desktop.readAloud.voices().then(
      (result) => current && setVoices(result),
      () => current && setVoices({ status: 'failed', problem: 'The voices couldn’t be listed.' }),
    )
    return () => {
      current = false
    }
  }, [region])
  return { settings, voices, changed: setSettings }
}
