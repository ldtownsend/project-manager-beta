import type { IDockviewPanelProps } from 'dockview-react'
import { Component, type ComponentType, type ReactNode } from 'react'
import type { PanelParams } from './shell/items'

interface Props {
  /** What failed, for the message: "This tab", "The app". */
  what: string
  children: ReactNode
  /** Offered beside Try again: closing the tab, reloading the window. */
  action?: { label: string; run: () => void }
}

/**
 * Catches an error thrown while its children render, so it doesn't unmount the
 * whole app and leave the window blank (Work Item 128). It shows what failed,
 * logs it, and offers to render again.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown) {
    console.error(`${this.props.what} failed to render`, error)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const { what, action } = this.props
    return (
      <div role="alert" className="flex h-full flex-col gap-3 overflow-auto p-6 text-sm">
        <p className="font-semibold">{what} hit an error and stopped drawing.</p>
        <p className="text-muted-foreground">The rest of the app is still working. Try again, or reload the window with ⌘R.</p>
        <pre className="bg-muted max-h-64 overflow-auto rounded p-3 text-xs whitespace-pre-wrap">{error.stack ?? error.message}</pre>
        <div className="flex gap-2">
          <button type="button" className="border-border hover:bg-muted rounded border px-3 py-1" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
          {action && (
            <button type="button" className="border-border hover:bg-muted rounded border px-3 py-1" onClick={action.run}>
              {action.label}
            </button>
          )}
        </div>
      </div>
    )
  }
}

/**
 * A tab component inside its own ErrorBoundary: an error in one tab leaves the
 * others, the Sidebar and the tab strip working. End-to-end tests make a tab
 * fail with the `failForTests` param.
 */
export function inErrorBoundary(Panel: ComponentType<IDockviewPanelProps<PanelParams>>) {
  function Guarded(props: IDockviewPanelProps<PanelParams>) {
    return (
      <ErrorBoundary what="This tab" action={{ label: 'Close tab', run: () => props.api.close() }}>
        <FailForTests message={props.params.failForTests} />
        <Panel {...props} />
      </ErrorBoundary>
    )
  }
  Guarded.displayName = `InErrorBoundary(${Panel.displayName ?? Panel.name})`
  return Guarded
}

function FailForTests({ message }: { message: string | undefined }) {
  if (message !== undefined && navigator.webdriver) throw new Error(message)
  return null
}
