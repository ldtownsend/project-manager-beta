import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './ErrorBoundary'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Without a boundary, an error while rendering unmounts the whole app and leaves a blank window (Work Item 128). */}
    <ErrorBoundary what="The app" action={{ label: 'Reload window', run: () => location.reload() }}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
