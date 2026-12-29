import type { DesktopApi } from '../../shared/api'
import type { T3Providers } from '../t3/t3Providers'

export function chatProviderApi(providers: T3Providers): DesktopApi['chatProvider'] {
  return {
    state: () => providers.state(),
    check: () => providers.check(),
    signIn: (methodId) => providers.signIn(methodId),
    cancelSignIn: () => providers.cancelSignIn(),
    openSignInPage: () => providers.openSignInPage(),
    finishSignIn: (pasted) => providers.finishSignIn(pasted),
    respond: (response) => providers.respond(response),
    install: () => providers.install(),
    update: () => providers.update(),
    dismissOlder: () => providers.dismissOlder(),
  }
}
