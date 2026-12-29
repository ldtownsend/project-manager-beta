import { ComposerBanner } from '@pm/chat-ui/chat/ComposerBanner'
import type { ComposerBannerStackItem } from '@pm/chat-ui/chat/ComposerBannerStack'
import { CopyButton } from '@pm/chat-ui/chat/CopyButton'
import { Button } from '@pm/chat-ui/ui/button'
import { Input } from '@pm/chat-ui/ui/input'
import { CircleAlert, CircleArrowUp } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { ProviderSignInStep, ProviderState } from '../../../../shared/api'
import { useProviderState } from './providerStore'
import { ProviderTerminal } from './ProviderTerminal'

const FIXES = { install: 'Install', signIn: 'Sign in', update: 'Update' }
const provider = () => window.desktop.chatProvider

/**
 * What the composer says of the Provider (spec §9; Work Item 274): the card of one that isn't ready, with its one fix,
 * or the notice that a newer version is out. `waiting`: no message goes until the card is gone.
 */
export function useProviderNotices(): { notices: ComposerBannerStackItem[]; waiting: boolean } {
  const state = useProviderState()
  if (state?.notReady) return { notices: [card(state)], waiting: true }
  if (state?.older) return { notices: [olderNotice(state, state.older)], waiting: false }
  return { notices: [], waiting: false }
}

function card(state: ProviderState): ComposerBannerStackItem {
  const { signIn } = state
  return {
    id: 'not-ready',
    variant: 'warning',
    icon: <CircleAlert />,
    title: titleOf(state),
    actions: (
      <>
        {signIn ? (
          <Button size="xs" variant="ghost" onClick={() => void provider().cancelSignIn()}>
            Cancel
          </Button>
        ) : (
          <FixButton state={state} />
        )}
        {/* TODO(Feature 261): opens the model picker, once it lists other Providers' models. */}
        <span title="Claude Code is the only Provider for now.">
          <Button size="xs" variant="ghost" disabled>
            Choose another Provider
          </Button>
        </span>
      </>
    ),
    children: <Details state={state} />,
  }
}

function olderNotice(state: ProviderState, { latest, canUpdate }: NonNullable<ProviderState['older']>): ComposerBannerStackItem {
  return {
    id: 'older-version',
    variant: 'info',
    icon: <CircleArrowUp />,
    title: `${state.name} ${state.version} is older than the newest, ${latest}.`,
    actions: canUpdate ? <UpdateButton state={state} /> : undefined,
    children: state.working || state.failed !== undefined || !canUpdate ? <Details state={state} /> : undefined,
    dismissLabel: `Dismiss the ${state.name} version notice`,
    onDismiss: () => void provider().dismissOlder(),
  }
}

function titleOf({ name, version, notReady }: ProviderState): string {
  switch (notReady?.reason) {
    case 'notInstalled':
      return `${name} isn’t installed.`
    case 'signedOut':
      return `${name} isn’t signed in.`
    case 'tooOld':
      return `${name}${version ? ` ${version}` : ''} is too old.`
    default:
      return `${name} isn’t ready.`
  }
}

function FixButton({ state }: { state: ProviderState }) {
  const [method, setMethod] = useState<string>()
  const { fix, methods = [], working } = state
  if (fix === 'update') return <UpdateButton state={state} />
  if (!fix) return null
  return (
    <>
      {fix === 'signIn' && methods.length > 1 && (
        <select aria-label="Sign in with" className="cursor-pointer bg-transparent text-xs outline-none" value={method ?? methods[0]!.id} onChange={(event) => setMethod(event.target.value)}>
          {methods.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )}
      <Button size="xs" disabled={working !== undefined} onClick={() => void (fix === 'install' ? provider().install() : provider().signIn(method))}>
        {FIXES[fix]}
      </Button>
    </>
  )
}

const UpdateButton = ({ state }: { state: ProviderState }) => (
  <Button size="xs" disabled={state.working !== undefined} onClick={() => void provider().update()}>
    {FIXES.update}
  </Button>
)

/** Under the card's title: the reason in full, how the fix is going and what it asks, and what to do by hand where the app has no fix, or Claude Code is too old. */
function Details({ state }: { state: ProviderState }) {
  const { notReady, signIn, working, failed, fix, help, older } = state
  const canFix = fix !== undefined || older?.canUpdate
  // A sign-in that failed is started again; an install or update that failed may only work by hand.
  // A Claude Code too old to chat with gets its command whether or not T3 can update it.
  const byHand = !signIn && !working && (!canFix || (failed !== undefined && fix !== 'signIn') || (notReady?.reason === 'tooOld' && help.command !== undefined))
  return (
    <ComposerBanner.Body className="grid gap-1.5 pe-2 pb-1 text-xs [overflow-wrap:anywhere]">
      {notReady?.reason === 'tooOld' && notReady.needs && <p>The Chat needs version {notReady.needs}.</p>}
      {notReady?.message && <p>{notReady.message}</p>}
      {failed !== undefined && <p className="text-destructive">{failed}</p>}
      {working && (
        <p>
          {working.fix === 'install' ? 'Installing' : 'Updating'} {state.name}…{working.percent !== undefined && ` ${working.percent}%`}
        </p>
      )}
      {signIn && <SignIn signIn={signIn} />}
      {byHand && <ByHand state={state} help={help} />}
    </ComposerBanner.Body>
  )
}

function ByHand({ state: { name, notReady }, help: { command, url } }: { state: ProviderState; help: ProviderState['help'] }) {
  if (command) {
    return (
      <p className="flex items-center gap-1">
        <span>
          Run <code className="select-all">{command}</code> in a Terminal.
        </span>
        <CopyButton text={command} label="Copy the command" />
      </p>
    )
  }
  if (!url) return null
  const how = notReady?.reason === 'notInstalled' ? `How to install ${name}` : notReady?.reason === 'signedOut' ? `How to sign in to ${name}` : notReady?.reason === 'other' ? `Set up ${name}` : `How to update ${name}`
  return (
    <p>
      <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
        {how}
      </a>
    </p>
  )
}

function SignIn({ signIn: { phase, step } }: { signIn: NonNullable<ProviderState['signIn']> }) {
  if (phase === 'starting') return <p>Starting the sign-in…</p>
  if (phase === 'verifying') return <p>Checking your account…</p>
  if (!step) return <p>This way to sign in can’t be shown here. Cancel it, and try another.</p>
  return <Step step={step} />
}

function Step({ step }: { step: ProviderSignInStep }) {
  switch (step.type) {
    case 'browser':
      return (
        <>
          <p className="flex flex-wrap items-center gap-1">
            Finish signing in in your browser.
            <OpenPage url={step.url} />
          </p>
          {step.pasteBack && (
            <Form
              // The page shows a code, which is as good as a password while it lasts.
              fields={[{ name: 'pasted', label: step.pasteBack === 'code' ? 'Paste the code the page shows' : 'If the last page doesn’t load, paste its address', secret: step.pasteBack === 'code' }]}
              submit="Continue"
              onSubmit={({ pasted = '' }) => provider().finishSignIn(pasted)}
            />
          )}
        </>
      )
    case 'deviceCode':
      return (
        <p className="flex flex-wrap items-center gap-1">
          Enter the code <code className="font-medium select-all">{step.userCode}</code>
          <CopyButton text={step.userCode} label="Copy the code" />
          in your browser.
          <OpenPage url={step.url} />
        </p>
      )
    case 'credentials':
      return <Form fields={step.fields} submit="Sign in" onSubmit={(values) => provider().respond({ type: 'credentials', values })} />
    case 'terminal':
      return <ProviderTerminal key={step.id} output={step.output} offset={step.offset} />
    case 'plaintextStorage':
      return (
        <p className="flex flex-wrap items-center gap-1">
          This computer has no keychain. Keep the sign-in in a file that isn’t encrypted?
          <Button size="xs" variant="ghost" onClick={() => void provider().respond({ type: 'plaintextStorage', allow: true })}>
            Keep it
          </Button>
          <Button size="xs" variant="ghost" onClick={() => void provider().respond({ type: 'plaintextStorage', allow: false })}>
            Don’t keep it
          </Button>
        </p>
      )
  }
}

const OpenPage = ({ url }: { url: string }): ReactNode => (
  <>
    <Button size="xs" variant="ghost" onClick={() => void provider().openSignInPage()}>
      Open the sign-in page
    </Button>
    <CopyButton text={url} label="Copy the sign-in link" />
  </>
)

/** A few fields and a button. Not a `form`: the card is inside the composer's own. */
function Form({ fields, submit, onSubmit }: { fields: { name: string; label: string; secret: boolean }[]; submit: string; onSubmit: (values: Record<string, string>) => Promise<void> }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const complete = fields.every(({ name }) => values[name]?.trim())
  function send() {
    if (!complete || sending) return
    setSending(true)
    void onSubmit(values).finally(() => setSending(false))
  }
  return (
    <div className="grid max-w-96 gap-1.5">
      {fields.map(({ name, label, secret }) => (
        <label key={name} className="grid gap-0.5">
          {label}
          <Input
            size="sm"
            type={secret ? 'password' : 'text'}
            autoComplete="off"
            value={values[name] ?? ''}
            onChange={(event) => setValues({ ...values, [name]: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              send()
            }}
          />
        </label>
      ))}
      <Button size="xs" variant="outline" className="w-fit" disabled={!complete || sending} onClick={send}>
        {submit}
      </Button>
    </div>
  )
}
