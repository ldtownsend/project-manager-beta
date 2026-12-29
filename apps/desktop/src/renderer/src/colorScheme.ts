import { useSyncExternalStore } from 'react'

export type ColorScheme = 'light' | 'dark'

const query = () => window.matchMedia('(prefers-color-scheme: dark)')

/** The system's light or dark mode, which the app's theme follows; for parts that take it as a value (Excalidraw). */
export function useColorScheme(): ColorScheme {
  return useSyncExternalStore(
    (listener) => {
      const media = query()
      media.addEventListener('change', listener)
      return () => media.removeEventListener('change', listener)
    },
    () => (query().matches ? 'dark' : 'light'),
  )
}
