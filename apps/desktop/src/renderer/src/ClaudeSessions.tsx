import { useEffect, useRef, useState } from 'react'
import type { ClaudeSession } from './shell/sessions'
import { sessionGroups, type CwdChoice } from './shell/tabCwd'
import { SidebarSection } from './SidebarSection'

type Kind = 'terminal' | 'chat'

/**
 * The Explorer's first section: open Claude Sessions, and buttons to start a new
 * Terminal or Chat. In a Workspace with Repos, each button first asks where:
 * the home repo or one of the Repos (Work Item 61), and the open Sessions are
 * listed by Repo, home first (Work Item 62). The section collapses from its
 * header (Work Item 181); its buttons stay.
 */
export function ClaudeSessions({
  sessions,
  cwdChoices = [],
  collapsed = false,
  onToggle = () => {},
  onShow,
  onNewTerminal,
  onNewChat,
}: {
  sessions: ClaudeSession[]
  /** Where a new one can run, home first; with one choice or none, the buttons start it there at once. */
  cwdChoices?: CwdChoice[]
  collapsed?: boolean
  onToggle?: () => void
  onShow: (session: ClaudeSession) => void
  onNewTerminal: (cwd: string) => void
  onNewChat: (cwd: string) => void
}) {
  const [choosing, setChoosing] = useState<Kind | null>(null)
  const start = (kind: Kind, cwd: string) => {
    setChoosing(null)
    if (kind === 'terminal') onNewTerminal(cwd)
    else onNewChat(cwd)
  }
  const ask = (kind: Kind) => {
    if (cwdChoices.length <= 1) start(kind, '')
    else setChoosing((now) => (now === kind ? null : kind))
  }

  const buttons = (
    <>
      <button
        type="button"
        aria-label="New Terminal"
        title="New Terminal (⌘⇧`)"
        {...(cwdChoices.length > 1 ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': choosing === 'terminal' } : {})}
        className="text-muted-foreground hover:bg-muted hover:text-foreground rounded px-1 font-mono text-xs"
        onClick={() => ask('terminal')}
      >
        &gt;_
      </button>
      <button
        type="button"
        aria-label="New Chat"
        title="New Chat (⌘⇧N)"
        {...(cwdChoices.length > 1 ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': choosing === 'chat' } : {})}
        className="text-muted-foreground hover:bg-muted hover:text-foreground rounded px-1 text-xs"
        onClick={() => ask('chat')}
      >
        ✦
      </button>
    </>
  )

  return (
    <SidebarSection title="Claude Sessions" collapsed={collapsed} onToggle={onToggle} actions={buttons}>
      {choosing && <CwdMenu kind={choosing} choices={cwdChoices} onChoose={(cwd) => start(choosing, cwd)} onClose={() => setChoosing(null)} />}
      {sessions.length === 0 ? (
        <p className="text-muted-foreground px-3 py-0.5 text-xs">None open.</p>
      ) : cwdChoices.length > 1 ? (
        // In a Workspace with Repos, the open Sessions come by Repo, home first (Work Item 62).
        sessionGroups(sessions, cwdChoices).map((group) => (
          <div key={group.cwd} data-session-group={group.cwd}>
            <h4 className="text-muted-foreground truncate px-3 pt-1 text-[11px]">{group.name}</h4>
            <SessionList sessions={group.sessions} label={group.name} onShow={onShow} />
          </div>
        ))
      ) : (
        <SessionList sessions={sessions} onShow={onShow} />
      )}
    </SidebarSection>
  )
}

/** Open Sessions, each a button that brings its tab to the front. */
function SessionList({ sessions, label, onShow }: { sessions: ClaudeSession[]; label?: string; onShow: (session: ClaudeSession) => void }) {
  return (
    <ul aria-label={label}>
      {sessions.map((session) => (
        <li key={session.panelId}>
          <button type="button" className="hover:bg-muted flex w-full gap-1.5 py-0.5 pr-2 pl-3 text-left" onClick={() => onShow(session)}>
            <span aria-hidden className="text-muted-foreground w-3 text-center font-mono">
              {session.kind === 'chat' ? '✦' : '>'}
            </span>
            <span className="truncate">{session.title}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const menuItem = 'hover:bg-muted focus:bg-muted flex w-full gap-2 pr-3 py-0.5 text-left outline-none'

/** Where a new Terminal or Chat runs: the home repo, a Repo or a Repo's worktree (indented under it), each with its branch. Escape or a click elsewhere closes it. */
function CwdMenu({ kind, choices, onChoose, onClose }: { kind: Kind; choices: CwdChoice[]; onChoose: (cwd: string) => void; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
    const away = (event: PointerEvent) => {
      if (!(event.target instanceof Node && menu.current?.parentElement?.contains(event.target))) onClose()
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [onClose])

  function move(by: number) {
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(at + by + items.length) % items.length]?.focus()
  }

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={kind === 'terminal' ? 'New Terminal in' : 'New Chat in'}
      className="border-border bg-background absolute right-2 z-10 mt-1 min-w-40 rounded border py-1 shadow-md"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
        else if (event.key === 'ArrowDown') move(1)
        else if (event.key === 'ArrowUp') move(-1)
        else return
        event.preventDefault()
      }}
    >
      {choices.map((choice) => (
        <button
          key={choice.cwd}
          type="button"
          role="menuitem"
          className={`${menuItem} ${choice.worktreeOf ? 'pl-6' : 'pl-3'}`}
          title={choice.worktreeOf ? `A worktree of ${choice.worktreeOf}` : undefined}
          onClick={() => onChoose(choice.cwd)}
        >
          <span className="truncate">{choice.name}</span>
          {choice.branch && <span className="text-muted-foreground ml-auto text-xs">⎇ {choice.branch}</span>}
        </button>
      ))}
    </div>
  )
}
