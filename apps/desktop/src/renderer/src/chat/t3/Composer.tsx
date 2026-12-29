import { ComposerBannerStack } from '@pm/chat-ui/chat/ComposerBannerStack'
import { composerMainSurfaceClassName, ComposerSurface } from '@pm/chat-ui/chat/ComposerSurface'
import { ContextChip, ContextChipAction, ContextChipLabel } from '@pm/chat-ui/chat/ContextChip'
import { Button } from '@pm/chat-ui/ui/button'
import type { DockviewPanelApi } from 'dockview-react'
import { ArrowUp, FileText, Plus, Square, SquareSlash, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatCommand, ChatImage } from '../../../../shared/api'
import { commandMatches, commandQuery, completeCommand } from '../../../../shared/chatCommands'
import { useFocusWhenActive } from '../../shell/focusWhenActive'
import type { FileItem } from '../../shell/items'
import { imageFiles, imageUrl } from '../chatImages'
import { chatCommands, stopTurn, type ChatState } from '../chatStore'
import { mentionQuery, useMentionOptions, type ChipView, type MentionOption } from '../contextChips'
import { ModelPickers, ModePicker } from './pickers'
import { useProviderNotices } from './ProviderCard'

/** What the user is writing, held by the Chat so that an approval in the composer's place doesn't lose it. */
export interface Draft {
  text: string
  setText: (text: string) => void
  images: ChatImage[]
  addImages: (files: File[]) => void
  removeImage: (index: number) => void
  chips: ChipView[]
  addChip: (item: FileItem) => void
  removeChip: (chip: ChipView) => void
}

/**
 * The composer: notices joined to its top, then the message, and a footer with images, commands, model,
 * effort, Context chips, the mode and send. Autocomplete for `/commands` and `@` for Context chips opens above it.
 */
export function Composer({ api, chatId, state, draft, onSend }: { api: DockviewPanelApi; chatId: string; state: ChatState; draft: Draft; onSend: () => void }) {
  const { text, setText, images } = draft
  const box = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const completion = useCompletion(chatId, draft)
  const provider = useProviderNotices()
  /** The message stays in the box while the Provider isn't ready for it (spec §9). */
  const send = () => {
    if (!provider.waiting) onSend()
  }
  // The box has focus whenever this Chat is the active tab, so typing starts the message without a click (Work Item 184).
  useFocusWhenActive(api, () => box.current)

  // The box grows a line at a time with what's typed, up to half the Chat's height, and
  // only then scrolls inside; it shrinks back as text goes (Work Item 101).
  useLayoutEffect(() => {
    const area = box.current
    if (!area) return
    area.style.height = 'auto'
    const wanted = area.scrollHeight
    const max = Math.floor((area.closest('section')?.clientHeight ?? 0) / 2)
    const capped = max > 0 && wanted > max
    area.style.height = `${capped ? max : wanted}px`
    area.style.overflowY = capped ? 'auto' : 'hidden'
  }, [text])

  return (
    <form
      className="px-4 pb-4"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <ComposerSurface.Shell>
        <CompletionList completion={completion} />
        <ComposerBannerStack items={provider.notices} />
        <ComposerSurface.Host>
          <div className={composerMainSurfaceClassName()}>
            <PendingImages images={images} onRemove={draft.removeImage} />
            <textarea
              ref={box}
              aria-label="Message Claude"
              placeholder="Ask Claude… / for commands, @ to add a note, Work Item or canvas"
              rows={1}
              value={text}
              className="placeholder:text-placeholder block min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-sm leading-relaxed outline-none"
              onChange={(event) => {
                setText(event.target.value)
                completion.reset()
              }}
              onPaste={(event) => {
                const files = imageFiles(event.clipboardData)
                if (files.length === 0) return
                // A pasted screenshot is only an image; anything that is text as well pastes its text too.
                if (!event.clipboardData.types.includes('text/plain')) event.preventDefault()
                draft.addImages(files)
              }}
              onKeyDown={(event) => {
                // Leave keys alone while an input method is composing.
                if (event.nativeEvent.isComposing || completion.takesKey(event)) return
                // Enter sends; Shift+Enter starts a new line.
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  send()
                }
              }}
            />
            <div className="flex flex-wrap items-center gap-1 px-2 pb-2 text-xs">
              <Button size="icon-xs" variant="ghost-muted" aria-label="Add images" title="Add images" onClick={() => picker.current?.click()}>
                <Plus aria-hidden />
              </Button>
              <input
                ref={picker}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? [])
                  event.target.value = ''
                  if (files.length > 0) draft.addImages(files)
                }}
              />
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="Commands"
                title="Commands"
                onClick={() => {
                  // Starts a command, as typing `/` does.
                  setText(text === '' || /\s$/.test(text) ? `${text}/` : `${text} /`)
                  completion.reset()
                  box.current?.focus()
                }}
              >
                <SquareSlash aria-hidden />
              </Button>
              <ModelPickers chatId={chatId} state={state} />
              <ContextChips chips={draft.chips} onRemove={draft.removeChip} />
              <div className="ml-auto flex items-center gap-1.5">
                <ModePicker chatId={chatId} mode={state.mode} />
                {state.running ? (
                  <Button size="icon-sm-pill" aria-label="Stop" title="Stop (Esc)" disabled={state.stopping} onClick={() => stopTurn(chatId)}>
                    <Square aria-hidden className="size-3 fill-current" />
                  </Button>
                ) : (
                  <Button type="submit" size="icon-sm-pill" aria-label="Send" title="Send (Enter)" disabled={provider.waiting || (!text.trim() && images.length === 0)}>
                    <ArrowUp aria-hidden className="size-4" strokeWidth={2.5} />
                  </Button>
                )}
              </div>
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </form>
  )
}

/** What the next message carries besides its text: the last focused tab, and any added with `@` or a drop. */
function ContextChips({ chips, onRemove }: { chips: ChipView[]; onRemove: (chip: ChipView) => void }) {
  if (chips.length === 0) return null
  return (
    <ul aria-label="Context chips" className="flex min-w-0 flex-wrap gap-1">
      {chips.map((chip) => (
        <ContextChip
          key={`${chip.item.kind}:${chip.address}`}
          kind="accent"
          className="bg-muted h-6 px-1.5"
          render={<li aria-label={chip.label} title={chip.address} />}
        >
          <FileText aria-hidden />
          <ContextChipLabel className="max-w-48">{chip.label}</ContextChipLabel>
          <ContextChipAction aria-label={`Remove ${chip.label}`} onClick={() => onRemove(chip)}>
            <X aria-hidden />
          </ContextChipAction>
        </ContextChip>
      ))}
    </ul>
  )
}

/** Images waiting to go with the next message, each with a button to take it out. */
function PendingImages({ images, onRemove }: { images: ChatImage[]; onRemove: (index: number) => void }) {
  if (images.length === 0) return null
  return (
    <ul aria-label="Images" className="flex flex-wrap gap-2 px-3.5 pt-3">
      {images.map((image, index) => (
        <li key={index} aria-label={`Image ${index + 1}`} className="relative">
          <img src={imageUrl(image)} alt="" className="border-border h-14 max-w-28 rounded-lg border object-cover" />
          <Button size="icon-tiny" variant="floating" aria-label={`Remove image ${index + 1}`} className="absolute -top-1.5 -right-1.5" onClick={() => onRemove(index)}>
            <X aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  )
}

type Completion = ReturnType<typeof useCompletion>
type Option = ChatCommand | MentionOption

/** What the `/command` or `@name` being typed at the end of the message could be. */
function useCompletion(chatId: string, { text, setText, addChip }: Draft) {
  const [commands, setCommands] = useState<ChatCommand[]>([])
  const [selected, setSelected] = useState(0)
  const [dismissed, setDismissed] = useState(false)

  // Typed commands go to Claude Code as they are; the list only helps type them,
  // at the start of the message or anywhere later, and finds a plugin's skills by their own name.
  const typing = commandQuery(text)
  const wantsCommands = typing !== undefined
  useEffect(() => {
    if (wantsCommands) void chatCommands(chatId).then(setCommands)
  }, [chatId, wantsCommands])
  const mentioning = dismissed ? undefined : mentionQuery(text)
  const mentions = useMentionOptions(mentioning)
  const options: Option[] = mentioning !== undefined ? mentions : typing === undefined || dismissed ? [] : commandMatches(commands, typing)
  const choice = options[Math.min(selected, options.length - 1)]

  function complete(option: Option) {
    if ('item' in option) {
      // `@name` makes a chip and leaves the message.
      addChip(option.item)
      setText(text.replace(/@[^\s@]*$/, ''))
    } else {
      setText(completeCommand(text, option.name))
    }
    setSelected(0)
  }

  return {
    kind: mentioning === undefined ? ('command' as const) : ('mention' as const),
    options,
    choice,
    complete,
    /** The message changed: the list shows again, from its top. */
    reset() {
      setSelected(0)
      setDismissed(false)
    },
    /** Uses a key pressed in the message box if the list is open and the key is for it. */
    takesKey(event: { key: string; shiftKey: boolean; preventDefault(): void }): boolean {
      if (!choice) return false
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        setSelected((options.indexOf(choice) + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
      } else if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && ('item' in choice || typing !== choice.name))) {
        complete(choice)
      } else if (event.key === 'Escape') {
        setDismissed(true)
      } else {
        return false
      }
      event.preventDefault()
      return true
    },
  }
}

function CompletionList({ completion: { kind, options, choice, complete } }: { completion: Completion }) {
  if (options.length === 0) return null
  return (
    <ul
      role="listbox"
      aria-label={kind === 'command' ? 'Commands' : 'Add to the message'}
      className="border-border bg-popover absolute inset-x-(--chat-composer-drawer-inset) bottom-full z-30 mb-1 max-h-60 overflow-auto rounded-xl border p-1 text-xs shadow-lg"
    >
      {options.map((option) => (
        <li
          key={'item' in option ? option.item.path : option.name}
          role="option"
          aria-label={'item' in option ? option.label : undefined}
          aria-selected={option === choice}
          className={`flex cursor-pointer gap-2 rounded-sm px-2 py-1 ${option === choice ? 'bg-accent' : ''}`}
          onMouseDown={(event) => {
            event.preventDefault()
            complete(option)
          }}
        >
          {'item' in option ? (
            <>
              <span className="truncate">{option.label}</span>
              <span className="text-muted-foreground ml-auto truncate">{option.item.path}</span>
            </>
          ) : (
            <>
              <span className="font-mono">/{option.name}</span>
              {option.argumentHint && <span className="text-muted-foreground font-mono">{option.argumentHint}</span>}
              <span className="text-muted-foreground truncate">{option.description}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
