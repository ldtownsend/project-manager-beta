import type { DesktopApi } from '../../shared/api'
import type { ReadAloudService } from '../readAloud'

export function readAloudApi(readAloud: ReadAloudService): DesktopApi['readAloud'] {
  return {
    settings: () => readAloud.settings(),
    saveAzureVoice: (voice) => readAloud.saveAzureVoice(voice),
    voices: () => readAloud.voices(),
    speak: (text) => readAloud.speak(text),
    downloadModel: () => readAloud.downloadModel(),
    cancelDownload: () => readAloud.cancelDownload(),
    removeModel: () => readAloud.removeModel(),
    saveLocalVoice: (voice) => readAloud.saveLocalVoice(voice),
    useEngine: (engine) => readAloud.useEngine(engine),
  }
}
