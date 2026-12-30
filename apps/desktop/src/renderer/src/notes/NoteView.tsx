import { useWindowCommands } from '@pm/editor-ui/commands/react'
import { EditorView, type EditorViewProps, type FileProperty, type FindRequest, type SetProperties } from '@pm/editor-ui/editor'
import { createImageExtension, handleImageDrop, handleImagePaste } from '@pm/editor-ui/editor/images'
import { createReadAloudReader, cutFirstChunk, segmentAt, type ReadAloudSegment } from '@pm/editor-ui/editor/readAloud'
import { createSelectionReader } from '@pm/editor-ui/editor/selection'
import { TagExtension } from '@pm/editor-ui/editor/tags'
import type { DockviewApi, DockviewPanelApi, IDockviewPanelProps } from 'dockview-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { parse as parseYaml } from 'yaml'
import type { AdoFieldDefinition } from '../../../shared/ado'
import type { TextFile, WriteResult } from '../../../shared/api'
import { isBrowsableUrl } from '../../../shared/browser'
import { matchOrdinal } from '../../../shared/search'
import { tagRangesIn } from '../../../shared/tags'
import { longTextSections, type LongTextSection } from '../../../shared/tabCustomFields'
import { CALENDAR_PROVIDER_LABEL, calendarLinkOf, frontMatterValue, withSavedBody, workItemRepoOf } from '../../../shared/workItems'
import { useOnScreenView } from '../onScreen'
import { readAloud, useReadable } from '../readAloud/readAloud'
import { useReveal } from '../search/reveal'
import { openChatWithSelection } from '../chat/startChips'
import { noteMenu } from './noteMenu'
import { useRepos } from '../shell/repoStore'
import { cwdOfFile } from '../shell/tabCwd'
import { useWikiLinks } from './wikiLinks'
import { useTagSuggestions } from './tags'
import { showNotesWithTag } from '../search/tagSearch'
import { useAppSettings } from '../settings/useAppSettings'
import { fileTitle, newBrowserItem, type PanelParams } from '../shell/items'
import { followMove, goToWorkItem, keepTab, openItem, type WorkItemStep } from '../shell/tabs'
import type { WorkItemHistory } from '../shell/workItemHistory'
import { fileStatusView, messageOf, useEditorFile, useTabFile, type DiskFile, type Snapshot } from '../tabFile'
import { affectsWorkItem, concernWorkItems, notifyWorkItemsChanged, useOwnWorkItemChanges, useStateSources } from '../workItems/useWorkItems'
import { isWorkItemFieldKey, WorkItemFields, WorkItemPathContext } from '../workItems/WorkItemFields'
import { WorkItemLinks, WorkItemNavigation } from '../workItems/WorkItemLinks'
import { TitleCommitContext, WorkItemTitle } from '../workItems/WorkItemTitle'

/** The silence after a Work Item's title and after a heading when read aloud, at normal speed (Work Item 148). */
const TITLE_PAUSE_MS = 500
const HEADING_PAUSE_MS = 350

/** How long typing must pause before a note saves itself (#21). */
export const AUTOSAVE_MS = 150

/**
 * Writes the editor's text; a Work Item's goes through the Work Item check,
 * which may refuse it; its path changes (`moved`) with its title (#36).
 */
type Write = (path: string, text: string, options: { onlyIfExists: boolean; base?: string }) => Promise<{ status: WriteResult | 'conflict'; moved?: string }>

/** What sets a note's tab apart from a Work Item's. */
interface Kind {
  read: (path: string, panel: DockviewPanelApi, onUid?: (uid: string | undefined) => void) => Promise<TextFile>
  write: Write
  /** Called each time the tab opens a path. */
  onOpen?: (path: string) => void
  /** Other changes in the Workspace that call for reading the file again. */
  rereadOn?: (paths: string[]) => boolean
  /** The tab saved a Work Item. */
  onOwnChange?: (path: string, panel: DockviewPanelApi) => void
  /** What the folded properties line shows. */
  propertiesSummary?: (properties: FileProperty[]) => ReactNode
  /** Drawn above the body. */
  heading?: EditorViewProps['heading']
  /** Drawn under the heading, and not read aloud with it. */
  links?: (properties: FileProperty[], path: string) => ReactNode
  /** Fields edited with pickers in the properties panel. */
  fields?: EditorViewProps['fields']
}

const NOTE: Kind = {
  read: (path) => window.desktop.workspace.readText(path),
  write: async (path, text, options) => ({ status: await window.desktop.workspace.writeFile(path, text, options) }),
  onOpen: (path) => void window.desktop.notes.markOpened(path),
}

const WORK_ITEM: Kind = {
  async read(path, panel, onUid) {
    const file = await window.desktop.workItems.open(path)
    if (file.status !== 'ok') return file
    onUid?.(file.item.uid)
    panel.setTitle(`#${file.item.id} ${file.item.title}`)
    return { status: 'ok', text: file.text }
  },
  async write(path, text, options) {
    const result = await window.desktop.workItems.save(path, text, options)
    if (result.status === 'rejected') throw new Error(result.problems.join(' '))
    if (result.status === 'conflict') return { status: 'conflict' }
    if (result.status === 'missing') {
      notifyWorkItemsChanged({ paths: [path] })
      return { status: 'missing' }
    }
    const { path: movedTo } = result
    notifyWorkItemsChanged({ paths: movedTo === path ? [path] : [path, movedTo] })
    return { status: 'written', moved: movedTo === path ? undefined : movedTo }
  },
  // A change of the Workspace's States changes what its Work Items may be.
  rereadOn: concernWorkItems,
  // After the tab saves a Work Item, its title (and so the tab's) may have changed.
  onOwnChange(path, panel) {
    void window.desktop.workItems.open(path).then((file) => {
      if (file.status === 'ok') panel.setTitle(`#${file.item.id} ${file.item.title}`)
    })
  },
  propertiesSummary: workItemSummary,
  heading: workItemHeading,
  links: (properties, path) => <WorkItemLinks properties={properties} path={path} />,
  fields: {
    keys: isWorkItemFieldKey,
    render: (properties, edit, body) => <WorkItemFields properties={properties} edit={edit} body={body} />,
  },
}

/**
 * A note's or Work Item's tab: Hubble's live Markdown editor over the file,
 * following changes made outside the app. A Work Item's fields are its
 * frontmatter, in the properties panel; its sections are `##` headings.
 */
export function NoteView(props: IDockviewPanelProps<PanelParams>) {
  // Each Work Item a tab goes to (Work Item 189) gets an editor of its own; the app's rename of it keeps the one it has.
  return <NoteTab key={props.params.visit ?? 0} {...props} />
}

function NoteTab({ params, api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const item = params.item
  const kind = item?.kind === 'workItem' ? WORK_ITEM : NOTE
  const path = item?.kind === 'note' || item?.kind === 'workItem' ? item.path : undefined
  const uidRef = useRef<string | undefined>(undefined)
  const { state: note, show, canWrite, reread } = useTabFile<DiskFile>({
    path,
    tabId: api.id,
    read: (path) => kind.read(path, api, (uid) => { uidRef.current = uid }),
    parse: (file) => file,
    followsMoves: true,
    onOpen: kind.onOpen,
    rereadOn: kind.rereadOn,
  })

  useOwnWorkItemChanges((change) => {
    if (path && kind === WORK_ITEM && affectsWorkItem(change, path, uidRef.current)) reread(path)
  })

  if (!path) return null
  const status = fileStatusView(path, note, () => api.close())
  if (status !== undefined) return status
  if (note.status !== 'open') return null
  if (note.disk.status === 'ok' && note.disk.generated) return <GeneratedFile path={path} text={note.disk.text} />
  const Editor = kind === WORK_ITEM ? WorkItemEditor : NoteEditor
  return (
    <Editor
      key={note.editorKey}
      path={path}
      visit={params.visit ?? 0}
      history={params.workItemHistory}
      initialMarkdown={note.initial.text}
      disk={note.disk}
      panel={api}
      shell={containerApi}
      canWrite={canWrite}
      write={kind.write}
      propertiesSummary={kind.propertiesSummary}
      heading={kind.heading}
      links={kind.links}
      fields={kind.fields}
      onDiskChanged={show}
      onConflict={kind === WORK_ITEM ? reread : undefined}
      workItemUid={kind === WORK_ITEM ? () => uidRef.current : undefined}
    />
  )
}

/** A Work Item's editor: a note's, knowing its type's long-text Custom field sections (ADO #698). */
function WorkItemEditor(props: NoteEditorProps) {
  const sources = useStateSources()
  const own = sources.repos[workItemRepoOf(props.path) ?? '']
  // Only a change to the definitions themselves gives a new function, not each read of them.
  const fieldsJson = JSON.stringify(own?.backend === 'ado' ? (own.fields ?? null) : null)
  const longText = useMemo(() => {
    const fields = JSON.parse(fieldsJson) as Record<string, AdoFieldDefinition[]> | null
    return (type: string | undefined) => longTextSections(type === undefined ? undefined : fields?.[type])
  }, [fieldsJson])
  return <NoteEditor {...props} longText={longText} />
}

/** A file the app writes over again (an Agent Workspace's instructions), to be read only: an edit would be lost. */
function GeneratedFile({ path, text }: { path: string; text: string }) {
  const name = path.split('/').pop()!
  return (
    <div className="flex h-full flex-col">
      <div role="status" className="bg-muted px-4 py-1">
        {name} is written by the app for this folder, and written again as you chat, so it is read-only. To change what it says, edit the Workspace's own {name}.
      </div>
      <textarea aria-label={`Text of ${name}`} readOnly spellCheck={false} className="min-h-0 flex-1 resize-none bg-transparent p-4 font-mono text-sm outline-none" value={text} />
    </div>
  )
}

const PILL = 'bg-muted text-foreground inline-block max-w-72 truncate rounded-full px-2 py-0.5 not-italic'

/** A Work Item's folded properties: its ID, type, title, tags, State, Queue and linked calendar event as pills, as far as its frontmatter has them. */
function workItemSummary(properties: FileProperty[]): ReactNode {
  const value = (key: string) => textProperty(properties, key)
  const tags = properties.find((p) => p.key === 'tags')
  const id = value('id')
  const pills = [
    ...(id ? [`#${id}`] : []),
    ...[value('type'), value('title')].filter((p): p is string => p !== undefined && p !== ''),
    ...(tags?.type === 'tags' ? tags.value : []),
    ...[value('state'), value('queue')].filter((p): p is string => p !== undefined && p !== ''),
  ]
  const link = linkedEvent(properties)
  return (
    <span aria-label="Work Item summary" className="flex min-w-0 flex-wrap items-center gap-1">
      {pills.map((pill, index) => (
        <span key={index} className={PILL} title={pill}>
          {pill}
        </span>
      ))}
      {link && (
        <span className={PILL} data-linked={link.provider} title={`On ${CALENDAR_PROVIDER_LABEL[link.provider]}, event ${link.eventId}`}>
          ↗ {CALENDAR_PROVIDER_LABEL[link.provider]}
        </span>
      )}
    </span>
  )
}

/** The frontmatter's text value under `key`, as far as it has one. */
function textProperty(properties: FileProperty[], key: string): string | undefined {
  const property = properties.find((p) => p.key === key)
  return property && 'value' in property && (typeof property.value === 'string' || typeof property.value === 'number')
    ? String(property.value)
    : undefined
}

/** A Work Item's title as an H1 above its body (Work Item 26); a new title goes into the frontmatter `title`, and its path follows it (#36). */
function workItemHeading(properties: FileProperty[], setProperties: SetProperties): ReactNode {
  return (
    <WorkItemTitle
      title={textProperty(properties, 'title') ?? ''}
      onChange={(title) => setProperties((current) => current.map((p) => (p.key === 'title' ? { key: 'title', type: 'text', value: title } : p)))}
    />
  )
}

/** The external event a Work Item is linked to (Work Item 54): its `calendar:` map reaches the editor as raw YAML. */
function linkedEvent(properties: FileProperty[]) {
  const property = properties.find((p) => p.key === 'calendar')
  if (!property || property.type !== 'unsupported') return undefined
  try {
    return calendarLinkOf((parseYaml(property.raw) as Record<string, unknown> | null)?.calendar)
  } catch {
    return undefined
  }
}

/**
 * The editor's Markdown has no final newline. Keep the one the file had (and
 * give new, empty files one), so saving doesn't churn diffs against files
 * written by Claude Code or other editors.
 */
function withFinalNewline(markdown: string, original: string): string {
  const wanted = original === '' || original.endsWith('\n')
  return wanted && markdown !== '' && !markdown.endsWith('\n') ? `${markdown}\n` : markdown
}

/** Reads a pasted or dropped image for the main process, which saves it beside the note (#11). */
async function saveImage(notePath: string, file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return (await window.desktop.images.save(notePath, bytes, file.type)).link
}

interface NoteEditorProps {
  path: string
  /** Which Work Item of the tab's this is, counted from 0 (Work Item 189). */
  visit: number
  /** The Work Items the tab showed before and after this one. */
  history: WorkItemHistory | undefined
  initialMarkdown: string
  /** The file as last read from disk, after an outside change. */
  disk: DiskFile
  panel: DockviewPanelApi
  /** The tab area, where a wiki link opens its target. */
  shell: DockviewApi
  /** False when the file has turned unreadable: nothing may be written over it. */
  canWrite: () => boolean
  write: Write
  /** What the folded properties line shows; a Work Item's pills. */
  propertiesSummary?: (properties: FileProperty[]) => ReactNode
  /** Drawn above the body; a Work Item's title as an H1. */
  heading?: EditorViewProps['heading']
  /** A Work Item's Parent and children, under its title. */
  links?: (properties: FileProperty[], path: string) => ReactNode
  /** A Work Item's field pickers. */
  fields?: EditorViewProps['fields']
  /** The editor learned something about the file itself: a save found it gone, or Save again brought it back. */
  onDiskChanged: (file: TextFile) => void
  /** Re-reads the file when a save reports a conflict, so Reload from disk has the latest text. */
  onConflict?: (path: string) => void
  /** A Work Item's uid, once read; absent for a note. */
  workItemUid?: () => string | undefined
  /** A Work Item type's long-text Custom field sections, which the store doesn't keep empty either (ADO #698). */
  longText?: (type: string | undefined) => readonly LongTextSection[]
}

function NoteEditor({
  path,
  visit,
  history,
  initialMarkdown,
  disk,
  panel,
  shell,
  canWrite,
  write,
  propertiesSummary,
  heading,
  links,
  fields,
  onDiskChanged,
  onConflict,
  workItemUid,
  longText,
}: NoteEditorProps) {
  /** What the editor holds, as Markdown without the final newline. */
  const latest = useRef(initialMarkdown)
  /** Text to give the editor; a new `revision` applies it as one undoable step. */
  const [shown, setShown] = useState({ text: initialMarkdown, revision: 0 })
  /** Where the note is now: the app's rename or move changes it under an open editor. */
  const pathRef = useRef(path)
  useLayoutEffect(() => {
    pathRef.current = path
  }, [path])
  const [problem, setProblem] = useState<string | null>(null)
  const { targets, open } = useWikiLinks(shell, setProblem, () => pathRef.current)
  const tagSuggestions = useTagSuggestions()
  // A ref, since the editor keeps the link handler it was created with.
  const openWebLinksInApp = useRef(false)
  const { settings } = useAppSettings()
  useLayoutEffect(() => {
    openWebLinksInApp.current = settings.openWebLinksInApp
  }, [settings.openWebLinksInApp])
  /** The right-click menu's Search for "…" and Extract current selection… (Work Item 217). */
  /** Opens a new Chat with the selection as its Context chip (Work Item 216); set below, once the tab's kind is known. */
  const startChat = useRef(() => {})
  const [contextMenu] = useState(() => noteMenu(setProblem, () => startChat.current()))
  /** Reads the editor's selection for a Chat message (#45), even with focus in the Chat. */
  const [selection] = useState(createSelectionReader)
  // A Search result opened here: select its match, with the find bar on its query (#48).
  const [findRequest, setFindRequest] = useState<FindRequest>()
  useReveal(panel.id, true, ({ query, match }) => setFindRequest({ query, index: matchOrdinal(saved.current, match.line, query) }))
  // Read aloud (Work Item 148): what the Tab says, sentence by sentence, and the mark on the one being read.
  const [reader] = useState(createReadAloudReader)
  /** A Work Item's title, drawn above the body: read first, and marked while it is. */
  const titleRef = useRef<HTMLDivElement>(null)
  const [readingTitle, setReadingTitle] = useState(false)
  useReadable(panel.id, {
    title: () => panel.title ?? fileTitle({ kind: 'note', path: pathRef.current }),
    source() {
      const title = titleRef.current?.textContent?.trim() ?? ''
      const spokenTitle = title ? [{ text: /[.!?]$/.test(title) ? title : `${title}.`, pauseAfterMs: TITLE_PAUSE_MS }] : []
      // With no title before it, a long opening sentence is cut at its first clause, to be heard sooner.
      const body = spokenTitle.length > 0 ? reader.segments() : cutFirstChunk(reader.segments())
      return {
        segments: [...spokenTitle, ...body.map((segment) => ({ text: segment.text, ...(segment.heading ? { pauseAfterMs: HEADING_PAUSE_MS } : {}) }))],
        show(index) {
          const inTitle = index !== null && index < spokenTitle.length
          setReadingTitle(inTitle)
          if (inTitle) titleRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          reader.show(index === null || inTitle ? null : (body[index - spokenTitle.length] ?? null))
        },
      }
    },
    // From where the user is (Work Item 149). A Work Item's title is above the text, so it is never part of this.
    sourceHere() {
      const selected = reader.selected()
      let said: ReadAloudSegment[]
      let startAt = 0
      // A selection with nothing to say in it, such as a lone full stop, counts as a caret at its start.
      if (selected && selected.length > 0) {
        // Only the selection, all of it; its first sentence is cut short as any read's is.
        said = cutFirstChunk(selected)
      } else {
        const body = reader.segments()
        const caret = reader.caret()
        startAt = caret === null ? -1 : segmentAt(body, caret)
        if (startAt === -1) return null
        // Everything is kept, so Previous can go back past the caret; the sentence the read opens with is cut short.
        said = [...body.slice(0, startAt), ...cutFirstChunk(body.slice(startAt))]
      }
      return {
        segments: said.map((segment) => ({ text: segment.text, ...(segment.heading ? { pauseAfterMs: HEADING_PAUSE_MS } : {}) })),
        startAt,
        show(index) {
          setReadingTitle(false)
          reader.show(index === null ? null : (said[index] ?? null))
        },
      }
    },
  })
  // Typing in the Tab, or a change from outside, ends its read: the place it was reading from has moved.
  useEffect(() => reader.onEdit(() => readAloud.stopTab(panel.id)), [reader, panel.id])
  // Made once: the editor keeps the extensions it was created with.
  const [extensions] = useState(() => [
    selection.extension,
    reader.extension,
    createImageExtension(() => pathRef.current, {
      save: saveImage,
      load: (notePath, src) => window.desktop.images.load(notePath, src),
      onError: (error) => setProblem(`Couldn't save the image: ${messageOf(error)}`),
    }),
    // Tags as pills, `#` suggestions, and ⌘-click for every Note with the tag (Work Item 212).
    TagExtension.configure({ findTags: tagRangesIn, suggestions: () => tagSuggestions.current, onOpenTag: showNotesWithTag }),
  ])

  const onDisk = (markdown: string): string => withFinalNewline(markdown, saved.current)

  function keepOwnTab() {
    const own = shell.getPanel(panel.id)
    if (own) keepTab(own)
  }

  // An outside change merges with what the editor holds: a clean note simply
  // reloads; unsaved edits that don't overlap it are kept and saved with it;
  // overlapping ones pause autosave behind the Changed on disk banner (#32).
  // The store gives a Work Item back in its own form (ADO #573): where it says what the tab saved, the tab keeps its form.
  const lastSaved = useRef<{ current: string }>(undefined)
  const diskShown = useMemo(
    () => {
      if (links === undefined || disk.status !== 'ok' || !lastSaved.current) return disk
      const type = frontMatterValue(disk.text, 'type')
      return { ...disk, text: withSavedBody(disk.text, lastSaved.current.current, longText?.(typeof type === 'string' ? type : undefined)) }
    },
    [disk, links, longText],
  )
  const { saved, save, bars } = useEditorFile<DiskFile>({
    path,
    disk: diskShown,
    initialText: initialMarkdown,
    ready: true,
    canWrite,
    snapshot: (): Snapshot => {
      const text = onDisk(latest.current)
      return { unchanged: text === saved.current, content: () => text }
    },
    editing: () => ({ text: onDisk(latest.current) }),
    show: showOutside,
    async write(text, options) {
      let target = pathRef.current
      let result = await write(target, text, options)
      // The app moved the note while this save was on its way: save it where it is now.
      while (result.status === 'missing' && target !== pathRef.current) {
        target = pathRef.current
        result = await write(target, text, options)
      }
      if (result.moved) followRename(target, result.moved)
      return result.status
    },
    onConflict: onConflict ? () => onConflict(pathRef.current) : undefined,
    onDiskChanged,
    close: () => panel.close(),
  })
  lastSaved.current = saved

  // Azure DevOps gets a Work Item's text edits in one go after a pause (ADO #582),
  // or as soon as the user leaves it: its tab closed, moved off or gone to another
  // Work Item, or the window out of focus.
  const leave = useRef(() => {})
  /** Takes a title still being typed, which the H1 otherwise gives on blur, a frame after the keyboard moves off. */
  const commitTitle = useRef<() => void>(null)
  useLayoutEffect(() => {
    leave.current = () => {
      commitTitle.current?.()
      const uid = workItemUid?.()
      // Saved first, so what was typed within the autosave's debounce goes too.
      if (uid !== undefined) void save().then(() => window.desktop.workItems.sync.flush(uid))
    }
  })
  useEffect(() => {
    const push = () => leave.current()
    const active = panel.onDidActiveChange((event) => {
      if (!event.isActive) push()
    })
    window.addEventListener('blur', push)
    return () => {
      active.dispose()
      window.removeEventListener('blur', push)
      push()
    }
  }, [panel])

  /** The save renamed the Work Item after its title: the tab (and the next save) follow it at once. */
  function followRename(from: string, path: string) {
    pathRef.current = path
    followMove(shell, from, path)
  }

  /**
   * Puts text in the editor as one undoable, highlighted step, at once: the
   * text was merged from what the editor holds now, and the editor is turned
   * into exactly this text, so a keystroke landing in between would be undone
   * and the cursor thrown into the changed lines.
   */
  function showOutside(text: string) {
    latest.current = text
    flushSync(() => setShown((shown) => ({ text, revision: shown.revision + 1 })))
  }

  // A Chat message saves the note first, so Claude reads what's on screen, and can carry its selection (#45).
  useOnScreenView(panel.id, { flush: () => save(), selection: () => selection.read(latest.current) })

  // ⌘S saves the tab you're working in at once, without waiting for the autosave.
  useWindowCommands([{ command: 'app.save', enabled: () => panel.isActive, run: () => void save() }], {
    scope: 'editor',
  })

  /** A Work Item tab goes to another Work Item (Work Item 189) once what it holds is saved, since its editor gives way to the next one's. */
  function go(step: WorkItemStep) {
    void save().then(() => {
      const own = shell.getPanel(panel.id)
      if (own) goToWorkItem(shell, own, step)
    })
  }
  const isWorkItem = links !== undefined
  // The shortcut and the right-click entry: the selection as it is now, in a Chat in the file's Repo (Work Item 216).
  const repos = useRepos()
  useLayoutEffect(() => {
    startChat.current = () => {
      const chosen = selection.read(latest.current)
      if (!chosen || chosen.text.trim() === '') return
      const filePath = pathRef.current
      openChatWithSelection(shell, cwdOfFile(repos, filePath), { item: { kind: isWorkItem ? 'workItem' : 'note', path: filePath }, selection: chosen })
    }
  })
  useWindowCommands([{ command: 'app.new-chat-with-selection', enabled: () => panel.isActive, run: () => startChat.current() }], {
    scope: 'editor',
  })
  const canGoBack = (history?.back.length ?? 0) > 0
  const canGoForward = (history?.forward.length ?? 0) > 0
  useWindowCommands(
    [
      { command: 'app.work-item-back', enabled: () => isWorkItem && panel.isActive && canGoBack, run: () => go('back') },
      { command: 'app.work-item-forward', enabled: () => isWorkItem && panel.isActive && canGoForward, run: () => go('forward') },
    ],
    { scope: 'editor' },
  )
  const navigation = {
    follow: (target: string, { toSide }: { toSide: boolean }) =>
      toSide ? openItem(shell, { kind: 'workItem', path: target }, { toSide }) : go({ link: target }),
    back: () => go('back'),
    forward: () => go('forward'),
    canGoBack,
    canGoForward,
  }

  return (
    <div
      className="flex h-full flex-col"
      // The mouse's back and forward buttons, as in a browser (Work Item 189).
      onMouseUp={(event) => {
        if (!isWorkItem || (event.button !== 3 && event.button !== 4)) return
        event.preventDefault()
        go(event.button === 3 ? 'back' : 'forward')
      }}
    >
      {bars}
      {problem && (
        <p role="alert" className="bg-destructive/10 text-destructive flex gap-2 px-4 py-1">
          <span className="flex-1">{problem}</span>
          <button type="button" className="underline" onClick={() => setProblem(null)}>
            Dismiss
          </button>
        </p>
      )}
      <div className="min-h-0 flex-1">
        <WorkItemPathContext value={path}>
          <TitleCommitContext value={commitTitle}>
            <WorkItemNavigation value={navigation}>
              <EditorView
                path={path}
                // The tab, not the path, is the document: a rename keeps its history. Going to another Work Item doesn't.
                documentId={visit === 0 ? panel.id : `${panel.id}#${visit}`}
                initialMarkdown={shown.text}
                undoableUpdate={shown.revision ? `outside change ${shown.revision}` : undefined}
                preserveHistoryOnUpdate
                saveDebounceMs={AUTOSAVE_MS}
                wikiTargets={targets}
                extensions={extensions}
                onPaste={handleImagePaste}
                onDrop={handleImageDrop}
                onLocalChange={(_, markdown) => {
                  latest.current = markdown
                  // An edit keeps a Preview tab. An outside change arrives through here too, but matches the disk.
                  if (onDisk(markdown) !== saved.current) keepOwnTab()
                }}
                // Save what the editor holds now: an autosave scheduled before a merge must not write the pre-merge text.
                onSave={() => save()}
                onOpenExternalLink={(href, { alternate }) => {
                  // The setting picks the usual way for a web link (Work Item 38); a click with the extra modifier takes the other.
                  // Another scheme (mailto:) isn't for a Browser Tab, which would refuse it.
                  if (isBrowsableUrl(href) && openWebLinksInApp.current !== alternate) openItem(shell, newBrowserItem(href))
                  // The main process sends web links to the default browser.
                  else window.open(href, '_blank', 'noopener')
                }}
                onOpenWikiLink={open}
                findRequest={findRequest}
                propertiesCollapsible
                propertiesSummary={propertiesSummary}
                heading={
                  heading &&
                  ((properties, setProperties) => (
                    <>
                      <div ref={titleRef} data-read-aloud-current={readingTitle || undefined} className={readingTitle ? 'pm-read-aloud-title' : undefined}>
                        {heading(properties, setProperties)}
                      </div>
                      {links?.(properties, path)}
                    </>
                  ))
                }
                fields={fields}
                contextMenu={contextMenu}
              />
            </WorkItemNavigation>
          </TitleCommitContext>
        </WorkItemPathContext>
      </div>
    </div>
  )
}
