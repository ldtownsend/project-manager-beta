import { cleanCommandBindings, commandRegistry, isDefaultCommandBinding, resolveCommandBinding, setCommandBindings, type CommandBindings, type CommandId } from '@pm/editor-ui/commands'
import { useCommandBindings } from '@pm/editor-ui/commands/react'
import { formatShortcut } from '@pm/editor-ui/shortcut'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { isMac } from '../platform'
import { chordFromEvent, commandsOnChord, shownConflicts } from './chords'
import { useAppSettings } from './useAppSettings'

const button = 'border-border hover:bg-muted rounded border px-2 py-0.5'
const COMMANDS = Object.keys(commandRegistry) as CommandId[]

/** What the shortcut cell being edited holds: nothing pressed yet, a chord, or `null` for unbound (Backspace). */
type Pending = { command: CommandId; chord: string | null | undefined }

/**
 * The Keyboard Shortcuts setting (Work Item 163), the body of its declaration
 * in `declarations.ts`: every named command with its shortcut. Click a shortcut and press a chord to rebind it (Enter saves,
 * Escape cancels, Backspace unbinds); Reset puts a row's default back and
 * Reset all every default. Two commands on one chord show it on both rows;
 * which fires is the registry's call, as today. The filter box narrows by
 * name, or, in record-keys mode, to whatever a pressed chord is bound to.
 * Bindings are per machine (`AppSettings.commandBindings`) and reach every
 * window through `settings.changed`.
 */
export function KeyboardShortcutsPage() {
  const bindings = useCommandBindings()
  const { change } = useAppSettings()
  const [pending, setPending] = useState<Pending | null>(null)
  const [filter, setFilter] = useState('')
  const [recording, setRecording] = useState(false)
  const [chordFilter, setChordFilter] = useState<string | null>(null)

  const save = (next: CommandBindings) => {
    const cleaned = cleanCommandBindings(next)
    // Applied here at once; main's broadcast brings the same map back to this and every other window.
    setCommandBindings(cleaned)
    change({ commandBindings: cleaned })
  }
  const rebind = (command: CommandId, chord: string | null) => save({ ...bindings, [command]: chord })
  const reset = (command: CommandId) => {
    const { [command]: _gone, ...rest } = bindings
    save(rest)
  }

  const shown = COMMANDS.filter((id) => {
    if (recording) return chordFilter === null || commandsOnChord(chordFilter, bindings).includes(id)
    const query = filter.trim().toLowerCase()
    return !query || commandRegistry[id].label.toLowerCase().includes(query) || id.includes(query)
  })
  const changed = Object.keys(bindings).length > 0

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <FilterBox
          recording={recording}
          filter={filter}
          chord={chordFilter}
          onFilter={setFilter}
          onChord={setChordFilter}
          onToggle={() => {
            setRecording(!recording)
            setChordFilter(null)
          }}
        />
        <button type="button" className={`${button} ml-auto`} disabled={!changed} onClick={() => save({})}>
          Reset all
        </button>
      </div>
      <table aria-label="Keyboard shortcuts" className="w-full border-collapse">
        <thead>
          <tr className="text-muted-foreground border-border border-b text-left text-xs">
            <th className="py-1 pr-2 font-medium">Command</th>
            <th className="py-1 pr-2 font-medium">Shortcut</th>
            <th className="py-1 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((id) => (
            <ShortcutRow
              key={id}
              id={id}
              bindings={bindings}
              pending={pending?.command === id ? pending : null}
              onEdit={() => setPending({ command: id, chord: undefined })}
              onPending={(chord) => setPending({ command: id, chord })}
              onSave={() => {
                if (pending?.chord !== undefined) rebind(id, pending.chord)
                setPending(null)
              }}
              onCancel={() => setPending(null)}
              onReset={() => reset(id)}
            />
          ))}
        </tbody>
      </table>
      {shown.length === 0 && <p className="text-muted-foreground">{recording ? 'Nothing is bound to that.' : 'No command matches.'}</p>}
    </div>
  )
}

function ShortcutRow({
  id,
  bindings,
  pending,
  onEdit,
  onPending,
  onSave,
  onCancel,
  onReset,
}: {
  id: CommandId
  bindings: CommandBindings
  pending: Pending | null
  onEdit: () => void
  onPending: (chord: string | null) => void
  onSave: () => void
  onCancel: () => void
  onReset: () => void
}) {
  const { label, defaultBinding } = commandRegistry[id]
  const binding = resolveCommandBinding(id, bindings)
  const modified = !isDefaultCommandBinding(id, binding)
  const conflicts = shownConflicts(id, bindings)
  const cell = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (pending) cell.current?.focus()
  }, [pending])

  const onKeyDown = (event: ReactKeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') return onCancel()
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) return onSave()
    if ((event.key === 'Backspace' || event.key === 'Delete') && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) return onPending(null)
    const chord = chordFromEvent(event, isMac)
    if (chord) onPending(chord)
  }

  const shows = pending ? pending.chord : binding
  return (
    <tr data-command={id} data-modified={modified || undefined} data-conflict={conflicts.length > 0 || undefined} className="border-border border-b">
      <td className="py-1 pr-2 align-top">
        {label}
        {modified && (
          <span data-modified-mark title={`Changed from ${defaultBinding ? formatShortcut(defaultBinding) : 'unbound'}`} aria-label="Changed from default" className="text-muted-foreground ml-1">
            •
          </span>
        )}
      </td>
      <td className="py-1 pr-2 align-top">
        <button
          ref={cell}
          type="button"
          aria-label={`Shortcut for ${label}`}
          data-recording={pending ? 'true' : undefined}
          title={pending ? 'Press the new shortcut, then Enter' : 'Click to change'}
          className={`${button} min-w-24 text-left font-sans ${pending ? 'ring-foreground/40 ring-2' : ''}`}
          onClick={pending ? undefined : onEdit}
          onKeyDown={pending ? onKeyDown : undefined}
          onBlur={pending ? onCancel : undefined}
        >
          {pending && shows === undefined ? <span className="text-muted-foreground">Press keys…</span> : shows ? formatShortcut(shows) : <span className="text-muted-foreground italic">unbound</span>}
        </button>
        {conflicts.length > 0 && (
          <span data-conflicts className="text-destructive ml-2 text-xs">
            Also {conflicts.map((other) => commandRegistry[other].label).join(', ')}
          </span>
        )}
      </td>
      <td className="py-1 text-right align-top">
        {modified && (
          <button type="button" aria-label={`Reset ${label}`} className={`${button} text-xs`} onClick={onReset}>
            Reset
          </button>
        )}
      </td>
    </tr>
  )
}

/** The filter box: by name, or in record-keys mode by the chord pressed in it. */
function FilterBox({
  recording,
  filter,
  chord,
  onFilter,
  onChord,
  onToggle,
}: {
  recording: boolean
  filter: string
  chord: string | null
  onFilter: (filter: string) => void
  onChord: (chord: string | null) => void
  onToggle: () => void
}) {
  const field = 'border-border bg-background rounded border px-2 py-1 outline-none'
  return (
    <>
      {recording ? (
        <button
          type="button"
          aria-label="Press keys to filter"
          className={`${field} min-w-56 text-left`}
          autoFocus
          onKeyDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
            if (event.key === 'Escape') return onToggle()
            if (event.key === 'Backspace') return onChord(null)
            const pressed = chordFromEvent(event, isMac)
            if (pressed) onChord(pressed)
          }}
        >
          {chord ? formatShortcut(chord) : <span className="text-muted-foreground">Press a shortcut…</span>}
        </button>
      ) : (
        <input type="search" aria-label="Filter commands" placeholder="Filter by name" className={`${field} min-w-56`} value={filter} onChange={(event) => onFilter(event.target.value)} />
      )}
      <button type="button" aria-pressed={recording} className={`${button} ${recording ? 'bg-muted' : ''}`} onClick={onToggle}>
        Record keys
      </button>
    </>
  )
}
