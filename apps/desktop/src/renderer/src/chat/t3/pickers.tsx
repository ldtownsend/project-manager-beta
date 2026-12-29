import { ComposerControl } from '@pm/chat-ui/chat/ComposerControl'
import { EffortGlyph, resolveEffortGlyph } from '@pm/chat-ui/chat/EffortGlyph'
import { ModelPicker } from '@pm/chat-ui/chat/ModelPicker'
import { FastForward, Gauge, Hand, Pause, Zap, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { CHAT_EFFORTS, type ChatEffort, type ChatMode, type ChatModel } from '../../../../shared/api'
import { chatModels, setChatEffort, setChatMode, setChatModel, type ChatState } from '../chatStore'
import { MODE_LABELS } from '../modes'

/** A footer menu shaped like the composer's other controls. A native select keeps it keyboard- and screen-reader-friendly. */
function FooterSelect({ icon, title, disabled, ...props }: ComponentProps<'select'> & { icon: ReactNode }) {
  return (
    <ComposerControl size="xs" title={title} data-disabled={disabled || undefined} className="focus-within:ring-ring focus-within:ring-2 focus-within:ring-inset" render={<label />}>
      {icon}
      <select disabled={disabled} className="cursor-pointer appearance-none bg-transparent outline-none [field-sizing:content]" {...props} />
    </ComposerControl>
  )
}

const MODES: [ChatMode, LucideIcon][] = [
  ['default', Hand],
  ['acceptEdits', FastForward],
  ['plan', Pause],
  ['auto', Zap],
]

/** The Chat's four permission modes. Feature 261 greys what a Provider can't honour. */
export function ModePicker({ chatId, mode }: { chatId: string; mode: ChatMode }) {
  const [, Icon] = MODES.find(([each]) => each === mode) ?? MODES[0]!
  return (
    <FooterSelect aria-label="Permission mode" title="Permission mode" icon={<Icon aria-hidden />} value={mode} onChange={(event) => void setChatMode(chatId, event.target.value as ChatMode)}>
      {MODES.map(([each]) => (
        <option key={each} value={each}>
          {MODE_LABELS[each]}
        </option>
      ))}
    </FooterSelect>
  )
}

/** The model and how much effort it puts into its thinking, both from the next message on. */
export function ModelPickers({ chatId, state: { model, effort, sessionId } }: { chatId: string; state: ChatState }) {
  const [models, setModels] = useState<ChatModel[] | null>(null)
  const [loading, setLoading] = useState(false)

  function load() {
    if (models !== null || loading) return
    setLoading(true)
    void chatModels(chatId).then((found) => {
      setLoading(false)
      // None: asked for again next time.
      if (found.length > 0) setModels(found)
    })
  }

  // Asking can start what the Chat runs on, so a new Chat waits until a menu is reached. One with a Session has it running.
  const started = sessionId !== undefined
  useEffect(() => {
    if (started) load()
  }, [started])

  const list = models ?? []
  // The chosen alias, else the row whose alias stands for the model the Session started on.
  const current = list.find((m) => m.value === model) ?? list.find((m) => model !== undefined && m.resolvedModel === model)
  const options = current || model === undefined ? list : [...list, { value: model, displayName: model, description: '' }]
  // Before a model is known, the default's levels (the first listed); before the list is, every level.
  const levels: readonly ChatEffort[] = models === null ? CHAT_EFFORTS : ((current ?? (model === undefined ? list[0] : undefined))?.effortLevels ?? [])
  const unsupported = levels.length === 0
  const chosen = effort && levels.includes(effort) ? effort : null
  const glyph = resolveEffortGlyph({ options: levels.map((level) => ({ id: level, label: level })) }, chosen)

  return (
    <>
      {/* One group until Feature 261 lists every Provider's models. */}
      <ModelPicker
        size="xs"
        label="Model"
        groups={options.length > 0 ? [{ id: 'claude', name: 'Claude Code', models: options.map((m) => ({ value: m.value, name: m.displayName, description: m.description })) }] : []}
        value={current?.value ?? model}
        valueName={current?.displayName ?? model ?? 'Default'}
        loading={loading}
        onOpen={load}
        onSelect={(next) => void setChatModel(chatId, next)}
      />
      <FooterSelect
        aria-label="Effort"
        title={unsupported ? 'This model has no effort setting.' : 'Effort'}
        icon={glyph ? <EffortGlyph count={glyph.count} filled={glyph.filled} size="xs" /> : <Gauge aria-hidden />}
        value={chosen ?? ''}
        disabled={unsupported}
        onPointerEnter={load}
        onFocus={load}
        onChange={(event) => void setChatEffort(chatId, event.target.value === '' ? undefined : (event.target.value as ChatEffort))}
      >
        <option value="">{unsupported ? 'Not for this model' : 'Default'}</option>
        {levels.map((level) => (
          <option key={level} value={level}>
            {level}
          </option>
        ))}
      </FooterSelect>
    </>
  )
}
