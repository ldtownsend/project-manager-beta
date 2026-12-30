import { useState, type ReactNode } from 'react'
import { WORKSPACE_SETTINGS_FILE } from '../../../shared/api'
import {
  chosenFieldRows,
  columnChosen,
  columnsTicked,
  columnsWithout,
  fieldsAdded,
  fieldsMatching,
  fieldsMoved,
  fieldsWithout,
  knownBoardFields,
  knownBoardStates,
  repoBoard,
  unknownBoardNames,
  type BoardSettings,
  type BoardSettingsChange,
  type KnownBoardFields,
} from '../../../shared/boardSettings'
import { useReadStateSources } from '../workItems/useWorkItems'
import { useBoardSettings } from './useBoardSettings'

/**
 * Settings › the Workspace › Boards › a Repo › Columns (ADO #690,
 * docs/specs/board-settings-custom-fields.md, section 2): which States get a
 * Column on the Active Board, written to the Repo's `workItems.board.columns`.
 * The file is the one source, so a hand edit shows at once (`useBoardSettings`).
 */
export function BoardColumnsSetting({ repo }: { repo: string }) {
  return <BoardSetting repo={repo}>{(board, sources, save) => <BoardColumns states={knownBoardStates(sources, repo)} board={board} onChange={(columns) => save({ columns })} />}</BoardSetting>
}

/**
 * Settings › the Workspace › Boards › a Repo › Fields (ADO #700, spec section 2):
 * which Custom fields its cards and tables show, in order, written to the Repo's
 * `workItems.board.fields` the way Columns writes its list. Only on an ADO Repo's
 * page (`adoOnly` in `declarations.ts`).
 */
export function BoardFieldsSetting({ repo }: { repo: string }) {
  return <BoardSetting repo={repo}>{(board, sources, save) => <BoardFields known={knownBoardFields(sources, repo)} board={board} onChange={(fields) => save({ fields })} />}</BoardSetting>
}

/** A Board page section: the Repo's settings and States read, its controls, why the last change failed, and where it is saved. */
function BoardSetting({
  repo,
  children,
}: {
  repo: string
  children: (board: BoardSettings, sources: NonNullable<ReturnType<typeof useReadStateSources>>, save: (change: BoardSettingsChange) => void) => ReactNode
}) {
  const { boards, problem, save } = useBoardSettings()
  const sources = useReadStateSources()
  if (!boards || !sources) return null
  return (
    <>
      {children(repoBoard(boards, repo), sources, (change) => save(repo, change))}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      <p className="text-muted-foreground text-xs">Saved in {WORKSPACE_SETTINGS_FILE}.</p>
    </>
  )
}

/**
 * The Columns section's controls: a checkbox per State of the Repo's process,
 * in process order, then each chosen name the process lacks as a flagged row
 * with a remove button. Before the process is cached (`states` null) it says
 * so, and shows what the file chooses.
 */
export function BoardColumns({ states, board, onChange }: { states: readonly string[] | null; board: BoardSettings; onChange: (columns: string[]) => void }) {
  if (states === null) {
    return (
      <p role="status" className="text-muted-foreground">
        This Repo's States aren't cached yet: they show here once its Work Items have synced from Azure DevOps.
        {board.columns !== null && ` Chosen in the file: ${board.columns.length > 0 ? board.columns.join(', ') : 'none'}.`}
      </p>
    )
  }
  const unknown = unknownBoardNames(board, { states, fields: null }).columns
  return (
    <ul aria-label="Columns" className="border-border divide-border divide-y rounded border">
      {states.map((state) => (
        <li key={state} className="px-3 py-1.5">
          <label className="flex items-center gap-2">
            <input type="checkbox" aria-label={state} checked={columnChosen(board, state)} onChange={(event) => onChange(columnsTicked(board, states, state, event.target.checked))} />
            {state}
          </label>
        </li>
      ))}
      {unknown.map((name) => (
        <li key={`unknown:${name}`} data-unknown-column={name} className="flex items-center gap-2 px-3 py-1.5">
          <span aria-hidden className="text-destructive">
            ⚠
          </span>
          <span className="italic">{name}</span>
          <span className="text-muted-foreground text-xs">not in this Repo's process</span>
          <button type="button" aria-label={`Remove ${name}`} className="text-destructive ml-auto px-1" onClick={() => onChange(columnsWithout(board, name))}>
            Remove
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * The Fields section's controls: the chosen fields in order, each with buttons
 * to move it up or down and to remove it, and a flag on a name the process lacks
 * or never shows; then a search over the shown Custom fields not yet chosen,
 * each with an Add button. Before the definitions are cached (`known` null) it
 * says so, and lists what the file chooses, unflagged.
 */
export function BoardFields({ known, board, onChange }: { known: KnownBoardFields | null; board: BoardSettings; onChange: (fields: string[]) => void }) {
  const [query, setQuery] = useState('')
  const rows = chosenFieldRows(board, known)
  const offered = known ? fieldsMatching(known.shown.filter((field) => !rows.some((row) => row.definition === field)), query) : []
  return (
    <div className="space-y-3">
      {known === null && (
        <p role="status" className="text-muted-foreground">
          This Repo's Custom fields aren't cached yet: they show here once its Work Items have synced from Azure DevOps.
        </p>
      )}
      {rows.length === 0 ? (
        <p className="text-muted-foreground">None chosen: cards and tables show no Custom fields.</p>
      ) : (
        <ol aria-label="Chosen fields" className="border-border divide-border divide-y rounded border">
          {rows.map((row, index) => {
            const label = row.definition?.name ?? row.name
            return (
              <li key={row.name} data-chosen-field={row.name} data-flagged={row.flag ?? undefined} className="flex items-center gap-2 px-3 py-1.5">
                {row.flag && (
                  <span aria-hidden className="text-destructive">
                    ⚠
                  </span>
                )}
                {row.definition ? (
                  <span>
                    {row.definition.name} <span className="text-muted-foreground text-xs">{row.definition.referenceName}</span>
                  </span>
                ) : (
                  <span className={row.flag ? 'italic' : undefined}>{row.name}</span>
                )}
                {row.flag && <span className="text-muted-foreground text-xs">{row.flag === 'unknown' ? "not in this Repo's process" : 'not a Custom field: never shown'}</span>}
                <span className="ml-auto flex items-center gap-1">
                  <button type="button" aria-label={`Move ${label} up`} title="Move up" className="px-1 disabled:opacity-40" disabled={index === 0} onClick={() => onChange(fieldsMoved(board, row.name, -1))}>
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${label} down`}
                    title="Move down"
                    className="px-1 disabled:opacity-40"
                    disabled={index === rows.length - 1}
                    onClick={() => onChange(fieldsMoved(board, row.name, 1))}
                  >
                    ↓
                  </button>
                  <button type="button" aria-label={`Remove ${label}`} className="text-destructive px-1" onClick={() => onChange(fieldsWithout(board, row.name))}>
                    Remove
                  </button>
                </span>
              </li>
            )
          })}
        </ol>
      )}
      {known !== null &&
        (known.shown.length === 0 ? (
          <p className="text-muted-foreground">This Repo's process has no Custom fields.</p>
        ) : (
          <div className="space-y-1">
            <input
              type="search"
              aria-label="Search Custom fields"
              placeholder="Search by name or reference name"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="border-border bg-background w-full rounded border px-2 py-1 outline-none"
            />
            {offered.length === 0 ? (
              <p className="text-muted-foreground px-1">{query.trim() ? 'No Custom fields match' : 'Every Custom field is chosen'}</p>
            ) : (
              <ul aria-label="Custom fields" className="border-border divide-border max-h-64 divide-y overflow-auto rounded border">
                {offered.map((field) => (
                  <li key={field.referenceName} data-offered-field={field.referenceName} className="flex items-center gap-2 px-3 py-1.5">
                    <span>
                      {field.name} <span className="text-muted-foreground text-xs">{field.referenceName}</span>
                    </span>
                    <button type="button" aria-label={`Add ${field.name}`} className="ml-auto px-1" onClick={() => onChange(fieldsAdded(board, field.referenceName))}>
                      Add
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
    </div>
  )
}
