import { AZURE_SPEECH_CONNECTION_ID, azureSpeechConnection, type Connection, type ConnectionSave, type ConnectionStatus } from '../shared/connections'
import type { ReadAloudService } from './readAloud'
import type { ConnectionHandler } from './connections'

/** How the connection stands when nothing has checked it since launch: the key was tried when it was saved. */
const connected = (region: string): ConnectionStatus => ({ state: 'never', summary: `Connected, in region ${region}` })

/**
 * Azure Speech as a Connection (Work Item 167): the one record stays under
 * `readAloud.azure` in the state file, with the key encrypted, and Read aloud
 * keeps the voice; this maps it. Saving tries the key and region against
 * Azure, as Read aloud always has, and Test asks Azure for its voices.
 */
export function azureSpeechConnections(readAloud: ReadAloudService): ConnectionHandler {
  /** How the last Test went, for the row; forgotten on relaunch and on a new key. */
  let status: ConnectionStatus | undefined

  async function list(): Promise<Connection[]> {
    const { azure } = await readAloud.settings()
    return azure ? [azureSpeechConnection(azure.region, status ?? connected(azure.region))] : []
  }
  return {
    feature: 'readAloud',
    kinds: ['azure-speech'],
    list,
    async save(input): Promise<ConnectionSave> {
      if (input.secret === null) return { status: 'rejected', problems: ['Azure Speech needs a key.'] }
      const saved = await readAloud.saveAzure({ region: input.fields.region ?? '', ...(input.secret !== undefined ? { key: input.secret } : {}) })
      if (saved.status === 'rejected') return saved
      status = { state: 'ok', summary: `Connected, in region ${saved.settings.azure!.region}` }
      return { status: 'saved', connection: azureSpeechConnection(saved.settings.azure!.region, status) }
    },
    async test(id) {
      const { azure } = await readAloud.settings()
      if (id !== AZURE_SPEECH_CONNECTION_ID || !azure) return { state: 'failing', summary: 'Gone', error: 'Azure Speech isn’t connected.' }
      const voices = await readAloud.voices()
      status =
        voices.status === 'ok'
          ? { state: 'ok', summary: `Connected, in region ${azure.region}` }
          : { state: 'failing', summary: 'Not working', error: voices.problem }
      return status
    },
    async remove(id) {
      if (id !== AZURE_SPEECH_CONNECTION_ID) return
      status = undefined
      await readAloud.removeAzure()
    },
  }
}
