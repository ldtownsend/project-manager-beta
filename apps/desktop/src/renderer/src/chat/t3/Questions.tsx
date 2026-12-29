import { ComposerSurface } from '@pm/chat-ui/chat/ComposerSurface'
import { Button } from '@pm/chat-ui/ui/button'
import { Input } from '@pm/chat-ui/ui/input'
import type { DockviewPanelApi } from 'dockview-react'
import { CircleQuestionMark } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import type { ChatAnswers, ChatQuestion } from '../../../../shared/api'
import { useFocusWhenActive } from '../../shell/focusWhenActive'

interface Answer {
  chosen: string[]
  written: string
}
const NONE: Answer = { chosen: [], written: '' }

/**
 * Claude's questions (Work Item 271), in place of the composer: each with the answers Claude suggests and room for
 * another. They go together, once every one has an answer. Escape and Stop end the turn, as in the rest of the Chat.
 */
export function Questions({ api, questions, stopping, onAnswer, onStop }: { api: DockviewPanelApi; questions: ChatQuestion[]; stopping: boolean; onAnswer: (answers: ChatAnswers) => void; onStop: () => void }) {
  const name = useId()
  const form = useRef<HTMLFormElement>(null)
  const [given, setGiven] = useState<Record<string, Answer>>({})
  useFocusWhenActive(api, () => form.current?.querySelector('input'))

  const of = ({ id }: ChatQuestion) => given[id] ?? NONE
  const change = (question: ChatQuestion, answer: Partial<Answer>) => setGiven((now) => ({ ...now, [question.id]: { ...(now[question.id] ?? NONE), ...answer } }))

  function choose(question: ChatQuestion, label: string) {
    if (!question.multiSelect) return change(question, { chosen: [label], written: '' })
    const { chosen } = of(question)
    change(question, { chosen: chosen.includes(label) ? chosen.filter((each) => each !== label) : [...chosen, label] })
  }

  const answers: ChatAnswers = Object.fromEntries(questions.map((question) => [question.id, [...of(question).chosen, of(question).written.trim()].filter(Boolean)]))
  const complete = questions.length > 0 && questions.every(({ id }) => answers[id]!.length > 0)

  return (
    <div className="px-4 pb-4">
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <form
            ref={form}
            role="dialog"
            aria-label="Claude has questions for you"
            className="relative z-10 flex max-h-[60vh] min-w-0 flex-col gap-3 p-3 text-xs"
            onSubmit={(event) => {
              event.preventDefault()
              if (complete && !stopping) onAnswer(answers)
            }}
          >
            <div className="flex min-h-0 flex-col gap-3 overflow-auto">
              {questions.map((question) => (
                <fieldset key={question.id} className="flex min-w-0 flex-col gap-1.5">
                  <legend className="mb-1.5 flex items-start gap-2 text-sm font-medium">
                    <CircleQuestionMark aria-hidden className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <span className="min-w-0 wrap-anywhere">{question.question}</span>
                  </legend>
                  {question.options.map(({ label, description, preview }) => (
                    <label key={label} className="border-border hover:bg-muted flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2">
                      <input
                        type={question.multiSelect ? 'checkbox' : 'radio'}
                        name={`${name}-${question.id}`}
                        className="mt-0.5"
                        checked={of(question).chosen.includes(label)}
                        onChange={() => choose(question, label)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="text-foreground block font-medium wrap-anywhere">{label}</span>
                        {description !== label && <span className="text-muted-foreground block wrap-anywhere">{description}</span>}
                        {preview && <pre className="bg-muted mt-1 max-h-40 overflow-auto rounded-md p-2 font-mono whitespace-pre-wrap">{preview}</pre>}
                      </span>
                    </label>
                  ))}
                  <Input
                    aria-label={`Another answer to: ${question.question}`}
                    placeholder="Another answer…"
                    value={of(question).written}
                    onChange={(event) => {
                      const written = event.target.value
                      change(question, { written, ...(question.multiSelect || !written.trim() ? {} : { chosen: [] }) })
                    }}
                  />
                </fieldset>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" title="Stop (Esc)" disabled={stopping} onClick={onStop}>
                Stop
              </Button>
              <Button type="submit" size="sm" disabled={!complete || stopping}>
                Answer
              </Button>
            </div>
          </form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  )
}
