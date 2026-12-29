// The lifecycle of a file's tab, shared by notes, Work Items and canvases:
// reading the file and following it on disk (`useTabFile`), and saving it
// and taking outside changes into the open editor (`useEditorFile`). The
// rule for an outside change is `outsideChange`, in shared.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TextFile, WriteResult } from '../../shared/api'
import { outsideChange, type Editing } from '../../shared/outsideChange'
import { ChangedOnDiskBanner } from './ChangedOnDiskBanner'
import { DeletedBar, UnreadableFile } from './FileBars'
import { setTabDeleted } from './shell/tabStatus'
import { touches, useWorkspaceChanges } from './workspaceChanges'

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error)

type Unreadable = Extract<TextFile, { status: 'unreadable' }>

/** A file as its editor reads it: its text (and whatever the tab parsed from it), or gone from disk. */
export type DiskFile = { status: 'ok'; text: string; generated?: boolean } | { status: 'missing' }

type Ok<F extends DiskFile> = Extract<F, { status: 'ok' }>

/**
 * What a file's tab shows. `open` keeps the editor (and its unsaved edits and
 * history) mounted while the file on disk comes and goes; `editorKey` is the
 * editor's React key, new each time it starts afresh.
 */
export type TabFileState<F extends DiskFile> =
  | { status: 'loading' }
  | { status: 'open'; initial: Ok<F>; disk: F; editorKey: number }
  /** Deleted before the editor ever had it: nothing to save again. */
  | { status: 'missing' }
  | { status: 'unreadable'; error: string; raw: string }
  | { status: 'error'; message: string }

/** A tab's own step, past reading the file as text: whether the editor may write the file, and what the tab shows next. */
export interface Step<F extends DiskFile> {
  writable: boolean
  next: (current: TabFileState<F>) => TabFileState<F>
}

let editorStarts = 0

/** A new `editorKey`, for an editor that starts afresh over the file. */
export const freshEditorKey = () => ++editorStarts

/** What the tab shows once the file has been read again. */
export function afterRead<F extends DiskFile>(current: TabFileState<F>, file: F): TabFileState<F> {
  const { status } = current
  if (current.status === 'open') return { ...current, disk: file }
  if (file.status === 'missing') return { status: 'missing' }
  // From a read-only state, such as unreadable, the editor starts afresh.
  const editorKey = status === 'loading' || status === 'missing' || status === 'error' ? 0 : freshEditorKey()
  return { status: 'open', initial: file as Ok<F>, disk: file, editorKey }
}

interface TabFileOptions<F extends DiskFile> {
  path: string | undefined
  tabId: string
  /** Reads the file: as text, or as a step of the tab's own. */
  read: (path: string) => Promise<TextFile | Step<F>>
  /** What the editor needs from the text; anything it can't use is unreadable, so it's never overwritten. */
  parse: (file: TextFile) => F | Unreadable
  /** A new path on an open editor is the app's own rename or move: keep the editor, its history and unsaved edits. */
  followsMoves: boolean
  /** Called each time the tab opens a path. */
  onOpen?: (path: string) => void
  /** Other changes in the Workspace that call for reading the file again. */
  rereadOn?: (paths: string[]) => boolean
}

/**
 * A file's tab, following the file on disk: read when opened, read again
 * when it changes outside the app, and marked Deleted in its tab while it's
 * gone. Only the latest read counts.
 */
export function useTabFile<F extends DiskFile>({
  path,
  tabId,
  read,
  parse,
  followsMoves,
  onOpen,
  rereadOn,
}: TabFileOptions<F>) {
  const [state, setState] = useState<TabFileState<F>>({ status: 'loading' })
  /** Reads finish in order of asking; only the latest counts. */
  const reads = useRef(0)
  /** False once the file is known not to be the editor's to write: unreadable, so never overwritten. */
  const writable = useRef(false)

  function step({ writable: canWrite, next }: Step<F>) {
    writable.current = canWrite
    setState(next)
  }

  /** Shows the file as read, or as the editor learned it: a save found it gone, or Save again brought it back. */
  function show(text: TextFile) {
    const file = parse(text)
    if (file.status === 'unreadable') {
      step({ writable: false, next: () => ({ status: 'unreadable', error: file.error, raw: file.raw }) })
    } else step({ writable: true, next: (current) => afterRead(current, file) })
  }

  function reread(path: string) {
    const id = ++reads.current
    read(path).then(
      (result) => {
        if (id !== reads.current) return
        if ('next' in result) step(result)
        else show(result)
      },
      (error: unknown) => id === reads.current && setState({ status: 'error', message: messageOf(error) }),
    )
  }

  useEffect(() => {
    if (!path) return
    setState((current) => (followsMoves && current.status === 'open' ? current : { status: 'loading' }))
    reread(path)
    onOpen?.(path)
    return () => {
      reads.current++
    }
  }, [path])

  useWorkspaceChanges((paths) => {
    if (path && (touches(paths, path) || rereadOn?.(paths))) reread(path)
  })

  const deleted = state.status === 'missing' || (state.status === 'open' && state.disk.status === 'missing')
  useEffect(() => {
    setTabDeleted(tabId, deleted)
  }, [tabId, deleted])
  useEffect(() => () => setTabDeleted(tabId, false), [tabId])

  return { state, show, step, reread, canWrite: () => writable.current }
}

/**
 * What the tab shows while it has no editor: nothing while loading, or why
 * the file can't be edited. Undefined when the tab shows its editor.
 */
export function fileStatusView<F extends DiskFile>(
  path: string,
  state: TabFileState<F>,
  close: () => void,
): ReactNode | undefined {
  switch (state.status) {
    case 'loading':
      return null
    case 'error':
      return (
        <p role="alert" className="text-muted-foreground p-4">
          Can't read {path}: {state.message}
        </p>
      )
    case 'unreadable':
      return <UnreadableFile path={path} error={state.error} raw={state.raw} />
    case 'missing':
      return <DeletedBar path={path} onClose={close} />
    default:
      return undefined
  }
}

/** What a save would write, taken when its turn comes: a file's text, or bytes for a binary file such as an .xlsx. */
export interface Snapshot<Content = string> {
  /** It's what is on disk already: only Save again writes it. */
  unchanged: boolean
  /** What to write: the text, or the bytes. */
  content: () => Content
  /** The content is on disk now. */
  saved?: () => void
}

interface EditorFileOptions<F extends DiskFile, Content> {
  path: string
  /** The file as last read from disk, after an outside change. */
  disk: F
  /** The text the editor opened with. */
  initialText: string
  /** False until the editor can be read and shown into. */
  ready: boolean
  /** False when the file has turned unreadable: nothing may be written over it. */
  canWrite: () => boolean
  /** What the editor holds now, to save; undefined while it can't say. */
  snapshot: () => Snapshot<Content> | undefined
  /** What the editor holds now, for an outside change. */
  editing: () => Editing
  /** Turns the editor into this text (the disk's, maybe merged with unsaved edits) as one undoable step. */
  show: (text: string, disk: Ok<F>) => void
  write: (content: Content, options: { onlyIfExists: boolean; base?: string }) => Promise<WriteResult | 'conflict'>
  /** Called when `write` reports a conflict, so the tab can re-read the latest text for Reload from disk. */
  onConflict?: () => void
  /**
   * What the tab reads back from disk once `content` is written, to tell an
   * outside change from the tab's own write. Only needed when the content
   * isn't the text itself, such as an .xlsx's bytes.
   */
  diskText?: (content: Content) => string
  /** Drops a scheduled autosave: a save or a reload is happening now. */
  cancelAutosave?: () => void
  /** Why unsaved edits can't be written over the file as now read from disk (`it …`), or null when they can: the Changed on disk banner then offers only Reload. */
  cantKeepMine?: (disk: Ok<F>) => string | null
  /** The editor learned something about the file itself: a save found it gone, or Save again brought it back. */
  onDiskChanged: (file: TextFile) => void
  /** Closes the tab, from the Deleted on disk bar. */
  close: () => void
}

/**
 * An open file's editor and the file on disk: saving, and taking changes made
 * outside the app. Writes run one at a time, so an older text never lands
 * last. Autosave only ever writes over the file as it is: a file deleted on
 * disk waits for Save again, and a conflict with the disk waits for Reload
 * from disk or Keep my edits.
 */
export function useEditorFile<F extends DiskFile, Content = string>({
  path,
  disk,
  initialText,
  ready,
  canWrite,
  snapshot,
  editing,
  show,
  write,
  onConflict,
  diskText = (content) => content as string,
  cancelAutosave,
  cantKeepMine,
  onDiskChanged,
  close,
}: EditorFileOptions<F, Content>) {
  /** What is on disk as far as this tab knows: written by it, or read after an outside change. */
  const saved = useRef(initialText)
  const writing = useRef<Promise<void>>(Promise.resolve())
  const [saveError, setSaveError] = useState<string | null>(null)
  /** Unsaved edits and an outside change can't be put together: autosave waits for the user's choice. */
  const [conflict, setConflict] = useState(false)
  const paused = useRef(false)
  function pause(on: boolean) {
    paused.current = on
    setConflict(on)
  }
  const deleted = disk.status === 'missing'
  const deletedRef = useRef(deleted)
  useEffect(() => {
    deletedRef.current = deleted
  }, [deleted])

  function save({ again = false, force = false } = {}) {
    cancelAutosave?.()
    writing.current = writing.current.then(async () => {
      if (!canWrite()) return
      const draft = snapshot()
      if (!draft || (!again && !force && (deletedRef.current || paused.current || draft.unchanged))) return
      const content = draft.content()
      try {
        const result = await write(content, { onlyIfExists: !again, ...(again || force ? {} : { base: saved.current }) })
        if (result === 'missing') {
          onDiskChanged({ status: 'missing' })
          return
        }
        if (result === 'conflict') {
          pause(true)
          onConflict?.()
          return
        }
        const text = diskText(content)
        saved.current = text
        draft.saved?.()
        setSaveError(null)
        if (again) onDiskChanged({ status: 'ok', text })
      } catch (error) {
        setSaveError(messageOf(error))
      }
    })
    return writing.current
  }

  // An outside change, once any save on its way has landed (#32).
  useEffect(() => {
    if (disk.status !== 'ok') {
      pause(false)
      return
    }
    if (!ready) return
    const file = disk as Ok<F>
    let current = true
    void writing.current.then(() => {
      if (!current) return
      const outcome = outsideChange(saved.current, editing(), file.text)
      if (outcome.kind === 'unchanged') return
      if (outcome.kind === 'conflict') {
        pause(true)
        return
      }
      pause(false)
      saved.current = file.text
      if (outcome.show === undefined) return
      show(outcome.show, file)
      if (outcome.save) void save()
    })
    return () => {
      current = false
    }
  }, [disk, ready])

  function reloadFromDisk() {
    if (disk.status !== 'ok') return
    cancelAutosave?.()
    pause(false)
    saved.current = disk.text
    show(disk.text, disk as Ok<F>)
  }

  function keepMine() {
    pause(false)
    void save({ force: true })
  }

  /** Above the editor: the file deleted on disk, a conflict with it, or a save that failed. */
  const bars = (
    <>
      {deleted && <DeletedBar path={path} onSaveAgain={() => void save({ again: true })} onClose={close} />}
      {conflict && !deleted && (
        <ChangedOnDiskBanner
          path={path}
          onReload={reloadFromDisk}
          onKeepMine={keepMine}
          cantKeep={(disk.status === 'ok' && cantKeepMine?.(disk as Ok<F>)) || undefined}
        />
      )}
      {saveError && (
        <p role="alert" className="bg-destructive/10 text-destructive px-4 py-1">
          Couldn't save {path}: {saveError}
        </p>
      )}
    </>
  )

  return { saved, writing, save, bars }
}
