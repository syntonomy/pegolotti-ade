import '../assets/main.css'

import { createRoot } from 'react-dom/client'
import { i18n, loadRendererUiLanguage } from '../i18n/i18n'
import { TranslationScopeProvider } from '../i18n/translation-scope-provider'
import { initWebDeviceKeySupport } from './runtime/security/web-device-key-support'
import { PegolottiWebRoot } from './pairing/PegolottiWebRoot'
import { PEGOLOTTI_WEB_PATH } from '../../../shared/pegolotti-web'
import { takePegolottiWebPairingInput } from './pairing/pegolotti-web-pairing'

const isPegolottiWeb = window.location.pathname.replace(/\/$/, '') === PEGOLOTTI_WEB_PATH
const pegolottiInitialCode = isPegolottiWeb ? takePegolottiWebPairingInput() : ''
// A dedicated deployment must omit the desktop app, even from lazy chunks.
const fullWebRoot =
  import.meta.env.MODE === 'pegolotti-pwa' || isPegolottiWeb ? null : import('./FullWebRoot')

async function startWeb(): Promise<void> {
  const root = createRoot(document.getElementById('root') as HTMLElement)
  const keySupport = initWebDeviceKeySupport().catch((error: unknown) =>
    console.warn('[web] Device key probe failed', error)
  )
  if (fullWebRoot) {
    const [{ default: FullWebRoot }] = await Promise.all([fullWebRoot, keySupport])
    root.render(<FullWebRoot />)
    return
  }
  if (!isPegolottiWeb) {
    window.location.replace(PEGOLOTTI_WEB_PATH)
    return
  }

  document.documentElement.lang = 'fr'
  document.documentElement.classList.add('pegolotti-shell')
  void loadRendererUiLanguage('fr')
    .then((locale) => i18n.changeLanguage(locale))
    .catch(() => {})
  await keySupport
  root.render(
    <TranslationScopeProvider>
      <PegolottiWebRoot initialCode={pegolottiInitialCode} />
    </TranslationScopeProvider>
  )
}

void startWeb()
