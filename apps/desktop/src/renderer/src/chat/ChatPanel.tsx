import type { IDockviewPanelProps } from 'dockview-react'
import { useEffect } from 'react'
import type { PanelParams } from '../shell/items'
import { loadChatBackend, useChat } from './chatStore'
import { ChatView } from './ChatView'
import { T3ChatView } from './t3/T3ChatView'

/**
 * A Chat tab, in its backend's view (Work Item 270): the one place that picks between them. A Chat carrying
 * on a Session is on the Session's backend, which its tab has saved; a new one is on the backend it got as it opened.
 */
export function ChatPanel(props: IDockviewPanelProps<PanelParams>) {
  const item = props.params.item?.kind === 'chat' ? props.params.item : undefined
  const chatId = item?.id ?? ''
  const loaded = useChat(chatId).backend
  const backend = item?.sessionId ? (item.backend ?? 'agentSdk') : loaded
  const unknown = chatId !== '' && backend === undefined
  useEffect(() => {
    if (unknown) void loadChatBackend(chatId)
  }, [chatId, unknown])

  if (unknown) return null
  return backend === 't3' ? <T3ChatView {...props} /> : <ChatView {...props} />
}
