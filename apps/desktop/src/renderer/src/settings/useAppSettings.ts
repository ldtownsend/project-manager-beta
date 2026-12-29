import { useEffect, useState } from 'react'
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../../../shared/api'

/**
 * The app's settings (Work Item 38), kept current as any window's Settings
 * view changes them (`settings.changed`). The defaults until the first answer.
 * `change` shows a change at once, before main has saved it.
 */
export function useAppSettings(): { settings: AppSettings; change: (change: Partial<AppSettings>) => void } {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS)
  useEffect(() => {
    let current = true
    window.desktop.app.settings().then((loaded) => current && setSettings(loaded), () => {})
    const stop = window.desktop.on('settings.changed', setSettings)
    return () => {
      current = false
      stop()
    }
  }, [])
  const change = (change: Partial<AppSettings>) => {
    setSettings((all) => ({ ...all, ...change }))
    window.desktop.app.changeSettings(change).then(setSettings, () => window.desktop.app.settings().then(setSettings, () => {}))
  }
  return { settings, change }
}
