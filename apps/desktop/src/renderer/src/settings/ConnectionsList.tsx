import { useState } from 'react'
import type { SecretsInfo } from '../../../shared/calendarAccounts'
import {
  canAddConnection,
  CONNECTION_COLORS,
  connectionKind,
  connectionsByFeature,
  kindsOf,
  type Connection,
  type ConnectionFeature,
  type ConnectionFeatureInfo,
  type ConnectionInput,
  type ConnectionKindDeclaration,
} from '../../../shared/connections'
import { ACCOUNT_SWATCH } from './accountColors'
import { useConnections } from './useConnections'

const field = 'border-border bg-background w-full rounded border px-2 py-1 outline-none'
const button = 'border-border hover:bg-muted rounded border px-2 py-0.5'

const messageOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/**
 * The one list of Connections (Work Item 165): every Connection grouped by
 * the feature that owns it on the Connections page, or one feature's own on
 * its page (`feature`). Add, edit, test and remove (with a confirm step) work
 * the same in both, and a change made on either shows on the other at once,
 * since both read `connections.changed`. A kind's form is built from its
 * declaration in `CONNECTION_KINDS`, so a new kind needs no form of its own.
 */
export function ConnectionsList({ feature }: { feature?: ConnectionFeature }) {
  const { connections, secrets } = useConnections()
  return (
    <div className="space-y-4">
      <SecretsWarning secrets={secrets} />
      {connectionsByFeature(connections ?? [], feature).map((group) => (
        <ConnectionGroup key={group.feature.id} feature={group.feature} connections={connections ? group.connections : null} secrets={secrets} heading={!feature} />
      ))}
    </div>
  )
}

/** One feature's Connections: its heading on the Connections page, the rows, and Add. */
function ConnectionGroup({
  feature,
  connections,
  secrets,
  heading,
}: {
  feature: ConnectionFeatureInfo
  connections: Connection[] | null
  secrets: SecretsInfo | null
  heading: boolean
}) {
  /** The Connection being edited, `'new'` for one being added, or null for the list. */
  const [editing, setEditing] = useState<Connection | 'new' | null>(null)
  /** Actions under way, by Connection id: what the row says, or why the last one failed. */
  const [acting, setActing] = useState<Record<string, { state: 'waiting'; pending: string } | { state: 'failed'; error: string }>>({})

  const act = (connection: Connection, actionId: string) => {
    const action = connection.actions.find((each) => each.id === actionId)
    setActing((all) => ({ ...all, [connection.id]: { state: 'waiting', pending: action?.pending ?? 'Working…' } }))
    window.desktop.connections.act(connection.id, actionId).then(
      (result) =>
        setActing(({ [connection.id]: _done, ...rest }) => (result.status === 'failed' ? { ...rest, [connection.id]: { state: 'failed', error: result.error } } : rest)),
      (error: unknown) => setActing((all) => ({ ...all, [connection.id]: { state: 'failed', error: messageOf(error) } })),
    )
  }

  return (
    <section aria-label={heading ? feature.title : undefined} data-connections={feature.id} className="space-y-2">
      {heading && <h4 className="font-medium">{feature.title}</h4>}
      {editing ? (
        <ConnectionForm
          feature={feature}
          connection={editing === 'new' ? null : editing}
          secrets={secrets}
          onDone={(saved, followUp) => {
            setEditing(null)
            if (saved && followUp) act(saved, followUp)
          }}
        />
      ) : (
        <>
          {connections && connections.length > 0 && (
            <ul aria-label={`${feature.title} connections`} className="space-y-1">
              {connections.map((connection) => (
                <ConnectionRow key={connection.id} connection={connection} feature={feature} acting={acting[connection.id]} onAct={(id) => act(connection, id)} onEdit={() => setEditing(connection)} />
              ))}
            </ul>
          )}
          {connections?.length === 0 && <p className="text-muted-foreground italic">No {feature.noun}s yet.</p>}
          {/* A kind that is one per machine (Azure Speech) offers Add only while there is none. */}
          {canAddConnection(feature.id, connections ?? []) && (
            <button type="button" className={button} onClick={() => setEditing('new')}>
              Add {feature.noun}
            </button>
          )}
        </>
      )}
    </section>
  )
}

/** Where a secret would go when it is nowhere safe: said plainly, never silently used. */
function SecretsWarning({ secrets }: { secrets: SecretsInfo | null }) {
  if (!secrets) return null
  if (!secrets.available) {
    return (
      <p role="status" data-secrets-warning className="border-destructive/50 bg-destructive/10 rounded border px-2 py-1">
        Passwords and keys can't be stored on this machine: the OS keychain isn't available. Connections without a secret, such as ICS URL accounts, still
        work.
      </p>
    )
  }
  if (secrets.backend === 'basic_text') {
    return (
      <p role="status" data-secrets-warning className="border-amber-500/50 bg-amber-500/10 rounded border px-2 py-1">
        No keyring was found, so passwords and keys would be stored as plain text (Electron's basic_text backend). Prefer connections without a secret here,
        or set up GNOME Keyring or KWallet.
      </p>
    )
  }
  return null
}

function ConnectionRow({
  connection,
  feature,
  acting,
  onAct,
  onEdit,
}: {
  connection: Connection
  feature: ConnectionFeatureInfo
  acting?: { state: 'waiting'; pending: string } | { state: 'failed'; error: string }
  onAct: (action: string) => void
  onEdit: () => void
}) {
  const [removing, setRemoving] = useState(false)
  const [testing, setTesting] = useState(false)
  const kind = connectionKind(connection.kind)
  const color = connection.fields.color as keyof typeof ACCOUNT_SWATCH | undefined
  const test = () => {
    setTesting(true)
    window.desktop.connections.test(connection.id).finally(() => setTesting(false))
  }
  return (
    <li data-connection={connection.name} data-connection-state={connection.status.state} className="border-border space-y-0.5 rounded border px-2 py-1">
      <div className="flex items-center gap-2">
        {color && ACCOUNT_SWATCH[color] && <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${ACCOUNT_SWATCH[color]}`} />}
        <span className="min-w-0 flex-1 truncate font-medium">{connection.name}</span>
        {kind?.label !== connection.name && <span className="text-muted-foreground shrink-0">{kind?.label ?? connection.kind}</span>}
      </div>
      {connection.detail && (
        <p className="text-muted-foreground truncate" title={connection.detail}>
          {connection.detail}
        </p>
      )}
      <p data-connection-status className={connection.status.state === 'failing' ? 'text-destructive' : 'text-muted-foreground'}>
        {connection.status.summary}
      </p>
      {connection.status.error && (
        <p role="alert" data-connection-error className="text-destructive border-destructive/50 bg-destructive/10 rounded border px-2 py-1 break-words">
          {connection.status.error}
        </p>
      )}
      {acting?.state === 'waiting' && (
        <p role="status" data-action="waiting" className="text-muted-foreground">
          {acting.pending}
        </p>
      )}
      {acting?.state === 'failed' && (
        <p role="alert" data-action="failed" className="text-destructive border-destructive/50 bg-destructive/10 rounded border px-2 py-1 break-words">
          {acting.error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-0.5">
        {connection.actions.map((action) => (
          <button key={action.id} type="button" className={`${button} font-medium whitespace-nowrap`} onClick={() => onAct(action.id)}>
            {action.label}
          </button>
        ))}
        <button type="button" className={button} disabled={testing} onClick={test}>
          {testing ? `${feature.testLabel}ing…` : feature.testLabel}
        </button>
        <button type="button" className={button} onClick={onEdit}>
          Edit
        </button>
        {removing ? (
          <>
            <button type="button" className={`${button} text-destructive`} onClick={() => void window.desktop.connections.remove(connection.id)}>
              Remove {connection.name}
            </button>
            <button type="button" className={button} onClick={() => setRemoving(false)}>
              Keep
            </button>
          </>
        ) : (
          <button type="button" className={button} onClick={() => setRemoving(true)}>
            Remove
          </button>
        )}
      </div>
    </li>
  )
}

/**
 * Adding or changing a Connection, from its kind's declaration. A stored
 * secret is never shown: the field stays empty and leaving it empty keeps it.
 */
function ConnectionForm({
  feature,
  connection,
  secrets,
  onDone,
}: {
  feature: ConnectionFeatureInfo
  connection: Connection | null
  secrets: SecretsInfo | null
  /** With the Connection as saved and its follow-up action, or nothing when cancelled. */
  onDone: (saved?: Connection, followUp?: string) => void
}) {
  const kinds = kindsOf(feature.id)
  const [kind, setKind] = useState<ConnectionKindDeclaration>(() => (connection && connectionKind(connection.kind)) || kinds[0]!)
  const [name, setName] = useState(connection?.name ?? kind.fixedName ?? '')
  const [values, setValues] = useState<Record<string, string>>(() => ({ color: CONNECTION_COLORS[0], ...connection?.fields }))
  const [secret, setSecret] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const set = (key: string, value: string) => setValues((all) => ({ ...all, [key]: value }))

  const submit = async () => {
    setSaving(true)
    const input: ConnectionInput = {
      ...(connection ? { id: connection.id } : {}),
      kind: kind.kind,
      name: kind.fixedName ?? name,
      fields: Object.fromEntries(kind.fields.map((each) => [each.key, values[each.key] ?? ''])),
      ...(kind.secret && secret ? { secret } : {}),
    }
    try {
      const result = await (connection ? window.desktop.connections.change(input) : window.desktop.connections.add(input))
      if (result.status === 'saved') onDone(result.connection, result.followUp)
      else setProblems(result.problems)
    } catch (error) {
      setProblems([messageOf(error)])
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      aria-label={connection ? `Edit ${connection.name}` : `New ${feature.noun}`}
      className="space-y-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDone()
      }}
    >
      {!kind.fixedName && (
        <label className="block">
          <span className="text-muted-foreground">Name</span>
          <input aria-label="Connection name" className={field} autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {kinds.length > 1 && (
        <div role="radiogroup" aria-label="Type" className="border-border flex overflow-hidden rounded border">
          {kinds.map((option) => (
            <button
              key={option.kind}
              type="button"
              role="radio"
              aria-checked={option.kind === kind.kind}
              className={`flex-1 px-2 py-0.5 ${option.kind === kind.kind ? 'bg-muted font-medium' : 'hover:bg-muted/60'}`}
              onClick={() => setKind(option)}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
      {kind.intro && <p className="text-muted-foreground">{kind.intro}</p>}
      {kind.fields.map((each) =>
        each.type === 'color' ? (
          <div key={each.key} role="radiogroup" aria-label={each.label} className="flex gap-1.5">
            {CONNECTION_COLORS.map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-label={option}
                aria-checked={option === values[each.key]}
                className={`size-5 rounded-full ${ACCOUNT_SWATCH[option]} ${option === values[each.key] ? 'ring-foreground ring-2 ring-offset-1' : ''}`}
                onClick={() => set(each.key, option)}
              />
            ))}
          </div>
        ) : (
          <label key={each.key} className="block">
            <span className="text-muted-foreground">{each.label}</span>
            <input
              aria-label={each.label}
              className={field}
              required={each.required}
              autoComplete="off"
              placeholder={each.placeholder}
              value={values[each.key] ?? ''}
              onChange={(e) => set(each.key, e.target.value)}
            />
          </label>
        ),
      )}
      {kind.secret && (
        <label className="block">
          <span className="text-muted-foreground">{connection?.hasSecret ? kind.secret.keepLabel : kind.secret.label}</span>
          <input
            aria-label={kind.secret.label.replace(/\s*\(.*$/, '')}
            type="password"
            className={field}
            autoFocus={!!kind.fixedName && !connection}
            autoComplete="off"
            disabled={secrets ? !secrets.available : false}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </label>
      )}
      {problems.length > 0 && (
        <ul role="alert" className="text-destructive list-inside list-disc">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <div className="flex gap-2 pt-1">
        <button type="submit" className={`${button} font-medium`} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className={button} onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </form>
  )
}
