import type { DockviewApi } from 'dockview-react'
import { createContext, useContext, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { DEFAULT_CHAT_BACKEND, type ChatBackendId, type LinkTarget } from '../../../shared/api'
import { looksLikePath, pathsInText, type PathSpan } from '../../../shared/chatFiles'
import { openLinkTarget } from '../notes/wikiLinks'
import { useWorkspaceChanges } from '../workspaceChanges'
import { opensToSide } from '../platform'

// File paths in a Chat (#44): in replies and tool cards, a path to a file in
// the Workspace is a link. Notes, Work Items and canvases open in their module
// by the usual tab rule; anything else opens in VS Code.

/** The tab area a Chat opens files into. */
export const ChatShell = createContext<DockviewApi | null>(null)

interface Folder {
  /** The Chat's cwd, Workspace-relative (`''` for the Workspace root): a Repo's claude writes paths from there (Work Item 61). */
  cwd: string
  /** The backend the Chat itself is on. */
  backend: ChatBackendId
  /** The folders, absolute, that a path in the reply's prose may be under and hold spaces. */
  folders: readonly string[]
}

/** Where a Chat's paths are read from. */
const ChatFolder = createContext<Folder>({ cwd: '', backend: DEFAULT_CHAT_BACKEND, folders: [] })

/** Gives a Chat's replies and tool cards what their paths are read by. */
export function ChatFiles({ cwd, backend, children }: { cwd: string; backend: ChatBackendId; children: ReactNode }) {
  const [folders, setFolders] = useState<readonly string[]>([])
  const [checks, setChecks] = useState(0)
  // A folder can join them later, as an Agent Workspace does with a Workspace's first Chat at its root on T3.
  useWorkspaceChanges(() => setChecks((n) => n + 1))
  useEffect(() => {
    let current = true
    window.desktop.links.folders().then(
      (next) => current && setFolders((before) => (before.join('\n') === next.join('\n') ? before : next)),
      () => {},
    )
    return () => {
      current = false
    }
  }, [checks])
  const value = useMemo(() => ({ cwd, backend, folders }), [cwd, backend, folders])
  return <ChatFolder value={value}>{children}</ChatFolder>
}

/** Set inside a link to a file, so a path within its text isn't made a second link. */
const InFileLink = createContext(false)

/**
 * The file a mentioned path points at, or null while it isn't one. Checked
 * again when files change on disk, since Claude often names a file just
 * before or as it writes it.
 */
function useFileTarget(path: string): LinkTarget | null {
  const { cwd, backend } = useContext(ChatFolder)
  const [found, setFound] = useState<{ path: string; target: LinkTarget | null } | null>(null)
  const [checks, setChecks] = useState(0)
  useWorkspaceChanges(() => setChecks((n) => n + 1))
  useEffect(() => {
    let current = true
    window.desktop.links.file(path, cwd, backend).then(
      (target) => current && setFound({ path, target }),
      () => current && setFound({ path, target: null }),
    )
    return () => {
      current = false
    }
  }, [path, cwd, backend, checks])
  return found?.path === path ? found.target : null
}

/** `children` as a link to the file at `path` when there is one; otherwise as they are. */
export function FileLink({ path, children, className }: { path: string; children: ReactNode; className?: string }) {
  const shell = useContext(ChatShell)
  const inside = useContext(InFileLink)
  const target = useFileTarget(path)
  if (!target || !shell || inside) return <>{children}</>
  return (
    <a
      href="#"
      title={target.path}
      className={className ?? 'underline decoration-dotted underline-offset-2'}
      onClick={(event) => {
        event.preventDefault()
        void openLinkTarget(shell, target, { toSide: opensToSide(event) })
      }}
    >
      <InFileLink value={true}>{children}</InFileLink>
    </a>
  )
}

/** A Windows path's start, as written or as a link's URL has it: a drive, not a URL's scheme. */
const DRIVE = /^[a-z]:([\\/]|%5C)/i

/** A Markdown link's target as a path, or null when it's a URL or an anchor (`Inbox.md:3` is a path with a line, not a scheme). */
function hrefPath(href: string | undefined): string | null {
  if (!href || href.startsWith('#') || (!DRIVE.test(href) && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(href))) return null
  try {
    return decodeURI(href)
  } catch {
    return href
  }
}

/** How a reply's Markdown shows links and code: paths to files become links into the Workspace. */
const replyComponents: Components = {
  a: ({ href, children, node: _, ...props }) => {
    const path = hrefPath(href)
    return path === null ? (
      <a href={href} {...props}>
        {children}
      </a>
    ) : (
      <FileLink path={path}>{children}</FileLink>
    )
  },
  code: ({ children, className, node: _, ...props }: ComponentProps<'code'> & { node?: unknown }) => {
    const code = <code className={className} {...props}>{children}</code>
    return !className && typeof children === 'string' && looksLikePath(children) ? <FileLink path={children}>{code}</FileLink> : code
  },
}

/** The bits of mdast the plugin below touches. */
interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
}

/**
 * A remark plugin that turns paths in a reply's plain text (`research/fonts.md`,
 * an absolute path) into links, which `replyComponents.a` then opens. Text
 * already in a link or code is left as it is.
 */
function remarkFilePaths(folders: readonly string[] = []) {
  return (tree: MdNode) => {
    /** `text` from `from` to `to`, with these paths in it as links. */
    const split = (text: string, from: number, to: number, spans: PathSpan[]): MdNode[] => {
      const parts: MdNode[] = []
      let at = from
      for (const { start, end, inner = [] } of spans) {
        if (start > at) parts.push({ type: 'text', value: text.slice(at, start) })
        parts.push({ type: 'link', url: encodeURI(text.slice(start, end)), children: split(text, start, end, inner) })
        at = end
      }
      if (at < to) parts.push({ type: 'text', value: text.slice(at, to) })
      return parts
    }
    const visit = (node: MdNode) => {
      if (!node.children || node.type === 'link' || node.type === 'linkReference') return
      node.children = node.children.flatMap((child): MdNode[] => {
        if (child.type !== 'text' || !child.value) {
          visit(child)
          return [child]
        }
        const spans = pathsInText(child.value, folders)
        return spans.length === 0 ? [child] : split(child.value, 0, child.value.length, spans)
      })
    }
    visit(tree)
  }
}

/** `react-markdown` blanks a URL whose scheme it doesn't know, which a Windows drive looks like. */
const keepDrives = (url: string) => (DRIVE.test(url) ? url : defaultUrlTransform(url))

/** A reply's Markdown: GitHub-flavoured (tables, strikethrough, task lists), as Claude Code writes it, with paths as links. */
export function ReplyText({ children }: { children: string }) {
  const { folders } = useContext(ChatFolder)
  const plugins = useMemo(() => [remarkGfm, [remarkFilePaths, folders]] as ComponentProps<typeof Markdown>['remarkPlugins'], [folders])
  return (
    <Markdown remarkPlugins={plugins} components={replyComponents} urlTransform={keepDrives}>
      {children}
    </Markdown>
  )
}
