import { ApprovalActions, type ApprovalOption } from '@pm/chat-ui/chat/ApprovalActions'
import { ApprovalCard } from '@pm/chat-ui/chat/ApprovalCard'
import { ApprovalText } from '@pm/chat-ui/chat/ApprovalText'
import { ComposerSurface } from '@pm/chat-ui/chat/ComposerSurface'
import type { DockviewPanelApi } from 'dockview-react'
import { useRef } from 'react'
import type { ApprovalDecision } from '../../../../shared/api'
import { useFocusWhenActive } from '../../shell/focusWhenActive'
import type { Approval } from '../chatStore'
import { toolSummary } from './toolCalls'

const LABELS: Record<ApprovalDecision, string> = {
  allowOnce: 'Allow once',
  allowForSession: 'Allow for this Session',
  // Never offered here: only the Agent SDK has it, and the record names every answer.
  alwaysAllow: 'Always allow',
  deny: 'Deny',
  denyAndStop: 'Deny and stop',
}

/** The answers a request offers and no others, the one Enter gives first (spec §4). */
const approvalOptions = ({ decisions = [] }: Approval): ApprovalOption<ApprovalDecision>[] => decisions.map((decision) => ({ decision, label: LABELS[decision] }))

/**
 * Claude asking to use a tool, in place of the composer, whose keys it takes: a number picks its answer,
 * the arrows move between them, and Escape is Deny.
 */
export function ApprovalRequest({ api, approval, onAnswer }: { api: DockviewPanelApi; approval: Approval; onAnswer: (decision: ApprovalDecision) => void }) {
  const card = useRef<HTMLDivElement>(null)
  const options = approvalOptions(approval).map((option, index) => ({ ...option, shortcut: String(index + 1) }))
  const buttons = () => [...(card.current?.querySelectorAll<HTMLButtonElement>('[data-approval-answer]') ?? [])]
  useFocusWhenActive(api, () => buttons()[0])

  return (
    <div className="px-4 pb-4">
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <ApprovalCard
            ref={card}
            className="relative z-10"
            title={approval.title ?? `Claude wants to use ${approval.toolName}`}
            reason={approval.description}
            actions={<ApprovalActions options={options} onAnswer={onAnswer} />}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
              const picked = options.find((option) => option.shortcut === event.key)
              const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
              if (picked) {
                event.preventDefault()
                onAnswer(picked.decision)
              } else if (event.key === 'Escape' && options.some(({ decision }) => decision === 'deny')) {
                // Deny, rather than stopping the turn: the Chat's own Escape doesn't fire for it, unless the request can't be denied.
                event.preventDefault()
                onAnswer('deny')
              } else if (step !== 0) {
                const all = buttons()
                const at = all.findIndex((button) => button === document.activeElement)
                // From the request's own text, the arrows scroll it.
                if (at < 0) return
                event.preventDefault()
                all[(at + step + all.length) % all.length]?.focus()
              }
            }}
          >
            <ApprovalText text={toolSummary(approval.input) || JSON.stringify(approval.input, null, 2)} label={approval.toolName} />
          </ApprovalCard>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  )
}
