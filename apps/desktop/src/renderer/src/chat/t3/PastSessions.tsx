import { Button } from '@pm/chat-ui/ui/button'
import { History } from 'lucide-react'
import { useState } from 'react'
import type { PastSession } from '../../../../shared/api'

/** The past Chat Sessions started in this Chat's cwd, newest first; choosing one resumes it there. */
export function PastSessions({ chatId, onOpen }: { chatId: string; onOpen: (session: PastSession) => void }) {
  const [sessions, setSessions] = useState<PastSession[] | 'unread' | null>(null)
  const open = sessions !== null

  async function toggle() {
    if (open) setSessions(null)
    else setSessions(await window.desktop.chat.sessions(chatId).catch(() => 'unread' as const))
  }

  return (
    <div
      className="relative"
      onKeyDown={(event) => {
        // Escape closes the list; the Chat's own Escape (stop the turn) doesn't fire for it.
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        setSessions(null)
      }}
    >
      <Button size="icon-xs" variant="ghost-muted" aria-label="Past Sessions" title="Past Sessions" aria-expanded={open} data-pressed={open || undefined} onClick={() => void toggle()}>
        <History aria-hidden />
      </Button>
      {open && (
        <div className="border-border bg-popover absolute right-0 z-20 mt-1 max-h-80 w-80 overflow-auto rounded-lg border text-xs shadow-lg">
          {sessions === 'unread' ? (
            <p className="text-muted-foreground p-3">The past Chat Sessions couldn’t be read.</p>
          ) : sessions.length === 0 ? (
            <p className="text-muted-foreground p-3">No past Chat Sessions in this Workspace yet.</p>
          ) : (
            <ul aria-label="Past Sessions" className="p-1">
              {sessions.map((session) => (
                <li key={session.id}>
                  <button
                    type="button"
                    className="hover:bg-accent flex w-full items-baseline gap-2 rounded-sm px-2 py-1.5 text-left"
                    onClick={() => {
                      setSessions(null)
                      onOpen(session)
                    }}
                  >
                    <span className="truncate">{session.title}</span>
                    <span className="text-muted-foreground ml-auto shrink-0">{new Date(session.lastModified).toLocaleString()}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
