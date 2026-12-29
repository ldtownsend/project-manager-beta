import { useEffect, useState } from 'react'
import type { NewRepoDefaults, NewRepoRequest } from '../../../shared/api'

const field = 'border-border bg-background w-full rounded border px-2 py-1 outline-none'
const button = 'border-border hover:bg-muted rounded border px-2 py-0.5 disabled:opacity-50'

/** An error from main as its message, without Electron's "Error invoking remote method" prefix. */
const messageOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/**
 * New repo… in Settings' Repos section (Work Item 207): a name, where it goes
 * (beside the other Repos unless another folder is chosen), and Local only or
 * Create on GitHub, public or private. GitHub is offered only when `gh` is
 * installed and signed in; otherwise it says why. Create makes the repo and
 * checks it; a refusal (a name taken) shows here and nothing is made.
 */
export function NewRepoWizard({ create, onDone }: { create: (request: NewRepoRequest) => Promise<void>; onDone: () => void }) {
  const [defaults, setDefaults] = useState<NewRepoDefaults | null>(null)
  const [name, setName] = useState('')
  const [location, setLocation] = useState('')
  const [onGitHub, setOnGitHub] = useState(false)
  const [visibility, setVisibility] = useState<'public' | 'private'>('private')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    window.desktop.workspace.newRepoDefaults().then(
      (found) => {
        if (!live) return
        setDefaults(found)
        setLocation((current) => current || found.location)
      },
      (error: unknown) => live && setProblem(messageOf(error)),
    )
    return () => {
      live = false
    }
  }, [])

  const github = defaults?.github
  const choose = () => {
    window.desktop.workspace.pickNewRepoLocation().then((picked) => picked && setLocation(picked), (error: unknown) => setProblem(messageOf(error)))
  }
  const submit = () => {
    if (!name.trim()) {
      setProblem('Give the new repo a name.')
      return
    }
    setProblem(null)
    setBusy(true)
    create({ name: name.trim(), location, github: onGitHub ? { visibility } : null }).then(onDone, (error: unknown) => {
      setBusy(false)
      setProblem(messageOf(error))
    })
  }

  return (
    <div role="group" aria-label="New repo" className="border-border space-y-2 rounded border p-2">
      <label className="block space-y-1">
        <span className="text-xs">Name</span>
        <input
          aria-label="New repo name"
          autoFocus
          className={field}
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit()
            if (event.key === 'Escape') onDone()
          }}
        />
      </label>
      <div className="space-y-1">
        <span className="text-xs">Location</span>
        <div className="flex gap-2">
          <input aria-label="Location" className={field} value={location} disabled={busy} onChange={(event) => setLocation(event.target.value)} />
          <button type="button" className={button} disabled={busy} onClick={choose}>
            Choose…
          </button>
        </div>
      </div>
      <fieldset className="space-y-1" disabled={busy}>
        <legend className="text-xs">Where it lives</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="new-repo-where" checked={!onGitHub} onChange={() => setOnGitHub(false)} />
          Local only
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="new-repo-where" checked={onGitHub} disabled={!github?.ready} onChange={() => setOnGitHub(true)} />
          Create on GitHub{github?.ready ? ` as ${github.account}` : ''}
        </label>
        {github && !github.ready && <p className="text-muted-foreground ml-6 text-xs">{github.problem}</p>}
        {onGitHub && (
          <div className="ml-6 flex gap-4" role="radiogroup" aria-label="Visibility">
            <label className="flex items-center gap-2">
              <input type="radio" name="new-repo-visibility" checked={visibility === 'private'} onChange={() => setVisibility('private')} />
              Private
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="new-repo-visibility" checked={visibility === 'public'} onChange={() => setVisibility('public')} />
              Public
            </label>
          </div>
        )}
      </fieldset>
      <div className="flex gap-2">
        <button type="button" className={button} disabled={busy || !defaults} onClick={submit}>
          {busy ? 'Creating…' : 'Create'}
        </button>
        <button type="button" className={button} disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}
