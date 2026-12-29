import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import type { AzDeviceCode, AzHealth } from '../../../shared/ado'
import { latestOnly } from '../workspaceChanges'

const button = 'border-border hover:bg-muted rounded border px-2 py-0.5 disabled:opacity-60'

const EXTENSION = 'az extension add --name azure-devops'
/** How to install `az` itself, by platform: both are shown, since a Workspace's machines differ. */
const INSTALL_AZ = [
  { platform: 'macOS (Homebrew)', command: 'brew install azure-cli' },
  { platform: 'Windows (winget)', command: 'winget install --exact --id Microsoft.AzureCLI' },
]

/** This machine's `az` check, asked on showing the page, on coming back to the window, and on demand. Null until first answered. */
function useAzHealth() {
  const [health, setHealth] = useState<AzHealth | null>(null)
  const [checking, setChecking] = useState(true)
  const [check] = useState(() =>
    latestOnly(() => {
      setChecking(true)
      return window.desktop.ado
        .health()
        .then(setHealth, () => {})
        .finally(() => setChecking(false))
    }),
  )
  useEffect(() => {
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [check])
  return { health, checking, check }
}

/** Where a device-code sign-in is: not started, asking for a code, waiting on the person, or ended in a failure. */
type SigningIn = { state: 'idle' } | { state: 'starting' } | ({ state: 'waiting' } & AzDeviceCode) | { state: 'failed'; problem: string }

/**
 * The device-code sign-in as this page shows it. The sign-in runs in main, for
 * every window, so one under way when the page is opened (or the window comes
 * back) is picked up and followed to its end.
 */
function useSignIn(signedIn: () => void) {
  const [signingIn, setSigningIn] = useState<SigningIn>({ state: 'idle' })
  const cancelled = useRef(false)
  /** The code whose end is being awaited, so it is awaited once. */
  const following = useRef<string | null>(null)
  const follow = async (code: AzDeviceCode) => {
    if (following.current === code.code) return
    following.current = code.code
    setSigningIn({ state: 'waiting', ...code })
    const outcome = await window.desktop.ado.waitForSignIn()
    following.current = null
    setSigningIn(outcome.status === 'failed' ? { state: 'failed', problem: outcome.message } : { state: 'idle' })
    if (outcome.status === 'signed-in') signedIn()
  }
  const attach = useEffectEvent(async () => {
    const code = await window.desktop.ado.pendingSignIn()
    if (code) await follow(code)
  })
  useEffect(() => {
    const pickUp = () => void attach()
    pickUp()
    window.addEventListener('focus', pickUp)
    return () => window.removeEventListener('focus', pickUp)
  }, [])
  const start = async () => {
    cancelled.current = false
    setSigningIn({ state: 'starting' })
    const code = await window.desktop.ado.signIn()
    if (code.status === 'failed') return setSigningIn(cancelled.current ? { state: 'idle' } : { state: 'failed', problem: code.message })
    await follow(code.value)
  }
  const cancel = () => {
    cancelled.current = true
    void window.desktop.ado.cancelSignIn()
  }
  return { signingIn, start: () => void start(), cancel }
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={label}
      className={`${button} shrink-0 text-xs`}
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
      onBlur={() => setCopied(false)}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

function Command({ platform, command }: { platform: string; command: string }) {
  return (
    <li className="space-y-0.5">
      <p className="text-muted-foreground text-xs">{platform}</p>
      <div className="flex items-center gap-2">
        <code className="bg-muted min-w-0 flex-1 rounded px-2 py-1 font-mono text-xs select-all">{command}</code>
        <CopyButton text={command} label={`Copy ${command}`} />
      </div>
    </li>
  )
}

function Check({ name, label, ok, children }: { name: string; label: string; ok: boolean; children: ReactNode }) {
  return (
    <div data-check={name} className="flex gap-2">
      <span aria-hidden className={ok ? '' : 'text-destructive'}>
        {ok ? '✓' : '✕'}
      </span>
      <dt className="w-44 shrink-0">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  )
}

/**
 * Settings › Azure DevOps (ADO #569): whether this machine has `az`, its
 * `azure-devops` extension and a sign-in, the commands that install what is
 * missing, and signing in with a device code.
 */
export function AzureCliSetting() {
  const { health, checking, check } = useAzHealth()
  const { signingIn, start, cancel } = useSignIn(check)
  if (!health) return <p className="text-muted-foreground">Checking the Azure CLI…</p>
  const { az, extension, account, problem } = health
  // A check that couldn't finish says nothing about what it never reached.
  const unknown = (missing: string) => (problem ? 'Couldn’t check' : missing)
  // An `az` that is there but couldn't be asked isn't one to install again.
  const commands =
    !az && problem ? [] : [...(az ? [] : INSTALL_AZ), ...(extension ? [] : [{ platform: 'macOS and Windows', command: EXTENSION }])]
  const canSignIn = az !== null && (!account || account.expired)
  const busy = signingIn.state === 'starting' || signingIn.state === 'waiting'

  return (
    <>
      <dl className="space-y-1">
        <Check name="az" label="Azure CLI (az)" ok={az !== null}>
          {az ? `Installed, version ${az.version}` : unknown('Not installed')}
        </Check>
        <Check name="extension" label="azure-devops extension" ok={extension !== null}>
          {extension ? `Installed, version ${extension.version}` : unknown('Not installed')}
        </Check>
        <Check name="login" label="Azure sign-in" ok={account !== null && !account.expired}>
          {account ? (account.expired ? `${account.user}: the sign-in has expired` : account.user) : unknown('Not signed in')}
        </Check>
      </dl>
      {problem && (
        <p role="alert" className="text-destructive">
          {problem.message}
        </p>
      )}
      {commands.length > 0 && (
        <ul aria-label="Install commands" className="space-y-2">
          {commands.map((each) => (
            <Command key={each.command} {...each} />
          ))}
        </ul>
      )}
      {signingIn.state === 'waiting' && (
        <div role="status" className="border-border bg-muted/50 space-y-1 rounded border px-3 py-2">
          <p>
            Open{' '}
            <a href={signingIn.url} target="_blank" rel="noreferrer" className="underline">
              {signingIn.url}
            </a>{' '}
            and enter this code:
          </p>
          <div className="flex items-center gap-2">
            <code className="font-mono text-base select-all">{signingIn.code}</code>
            <CopyButton text={signingIn.code} label="Copy code" />
          </div>
          <p className="text-muted-foreground text-xs">Waiting for you to finish signing in…</p>
        </div>
      )}
      {signingIn.state === 'failed' && (
        <p role="alert" className="text-destructive">
          {signingIn.problem}
        </p>
      )}
      <div className="flex gap-2">
        {canSignIn && !busy && (
          <button type="button" className={button} onClick={start}>
            Sign in with Azure
          </button>
        )}
        {busy && (
          <button type="button" className={button} onClick={cancel}>
            Cancel sign-in
          </button>
        )}
        <button type="button" className={button} disabled={checking} onClick={check}>
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </div>
    </>
  )
}
