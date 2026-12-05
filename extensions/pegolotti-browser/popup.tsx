import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from '../../src/renderer/src/components/ui/button'
import { Input } from '../../src/renderer/src/components/ui/input'
import { Badge } from '../../src/renderer/src/components/ui/badge'

const scheme = matchMedia('(prefers-color-scheme: dark)')
const applyScheme = () => document.documentElement.classList.toggle('dark', scheme.matches)
applyScheme()
scheme.addEventListener('change', applyScheme)

type BrowserState = {
  paired: boolean
  paused: boolean
  status: string
  pendingOrigin?: string
  device: { name: string } | null
  origins: string[]
}

async function send(type: string, extra: Record<string, unknown> = {}) {
  const result: { ok?: boolean; error?: string; state?: BrowserState } =
    await chrome.runtime.sendMessage({ type, ...extra })
  if (!result?.ok || !result.state) {
    throw new Error(result?.error || 'Extension indisponible.')
  }
  return result.state
}

function Popup() {
  const [state, setState] = useState<BrowserState | null>(null)
  const [code, setCode] = useState('')
  const [site, setSite] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    function refreshState() {
      send('status')
        .then((next) => {
          if (active) {
            setState(next)
          }
        })
        .catch(() => {
          if (active) {
            setError('État du navigateur indisponible.')
          }
        })
    }
    refreshState()
    chrome.storage.onChanged.addListener(refreshState)
    return () => {
      active = false
      chrome.storage.onChanged.removeListener(refreshState)
    }
  }, [])
  async function act(work: () => Promise<BrowserState>) {
    setBusy(true)
    setError('')
    try {
      setState(await work())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Action indisponible.')
    } finally {
      setBusy(false)
    }
  }
  function grant(value: string) {
    try {
      const target = new URL(value)
      if (target.protocol !== 'https:' || target.username || target.password) {
        throw new Error('invalid_input')
      }
      const permission = chrome.permissions.request({ origins: [`${target.origin}/*`] })
      void act(async () => {
        if (!(await permission)) {
          throw new Error('Accès non autorisé. Vous pouvez réessayer depuis ce menu.')
        }
        setSite('')
        return send('site-granted', { origin: target.origin })
      })
    } catch {
      setError('Saisissez l’adresse HTTPS de votre fournisseur.')
    }
  }
  const status = state?.paused
    ? 'En pause'
    : state?.status === 'connected'
      ? 'Connecté à ADE'
      : state?.status === 'connecting'
        ? 'Connexion en cours…'
        : state?.paired
          ? 'ADE déconnecté'
          : 'À connecter'
  return (
    <main className="space-y-5 p-5">
      <header className="space-y-2">
        <h1 className="text-base font-semibold">Pegolotti ADE</h1>
        <p className="text-sm text-muted-foreground">Mon navigateur fournisseur</p>
        <Badge variant="outline" role="status">
          {status}
        </Badge>
      </header>
      {state && !state.paired && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            void act(async () => {
              const next = await send('connect', { code })
              setCode('')
              return next
            })
          }}
        >
          <label className="block space-y-2 text-sm">
            <span>Code de connexion ADE</span>
            <Input
              type="password"
              autoComplete="off"
              value={code}
              disabled={busy}
              onChange={(event) => setCode(event.target.value)}
              aria-invalid={!!error}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Dans ADE, ouvrez Connexions → Navigateur fournisseur et copiez le code.
          </p>
          <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
            <p>
              En connectant Chrome, vous autorisez la transmission à ADE des pages, informations de
              compte, prix, factures et paniers nécessaires aux actions demandées. Vous choisissez
              les sites fournisseurs autorisés.
            </p>
            <p>
              L’assistant ADE peut les transmettre au fournisseur d’IA choisi dans ADE, par exemple
              OpenAI ou Google, selon vos réglages et votre accord dans ADE.
            </p>
            <a
              className="underline underline-offset-4"
              target="_blank"
              rel="noreferrer"
              href="https://pegolotti-assistance.pegolotti.chatgpt.site/extension-chrome/confidentialite/"
            >
              Confidentialité de l’extension
            </a>
          </div>
          <Button type="submit" disabled={busy || !code.trim()} className="w-full">
            Connecter Chrome
          </Button>
        </form>
      )}
      {state?.paired && (
        <section className="space-y-3">
          <p className="text-sm">
            Les actions demandées dans ADE utilisent les sites que vous autorisez ici.
          </p>
          <div className="flex gap-2">
            <Button
              className="flex-1"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                void act(() => send(state.paused ? 'resume' : 'pause'))
              }}
            >
              {state.paused ? 'Reprendre' : 'Mettre en pause'}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                void act(() => send('disconnect'))
              }}
            >
              Déconnecter
            </Button>
          </div>
          {state.status === 'disconnected' && !state.paused && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                void act(() => send('retry'))
              }}
            >
              Réessayer la connexion
            </Button>
          )}
        </section>
      )}
      {state?.pendingOrigin && (
        <section className="space-y-3 rounded-xl border border-border p-3">
          <p className="text-sm">
            ADE demande l’accès à <strong>{new URL(state.pendingOrigin).hostname}</strong>.
          </p>
          <Button disabled={busy} onClick={() => grant(state.pendingOrigin!)}>
            Autoriser ce fournisseur
          </Button>
          <p className="text-xs text-muted-foreground">Relancez ensuite l’action dans ADE.</p>
        </section>
      )}
      {state?.paired && (
        <section className="space-y-3 border-t border-border pt-4">
          <h2 className="text-sm font-semibold">Sites autorisés</h2>
          {state.origins.length === 0 ? (
            <p className="text-xs text-muted-foreground">Aucun site autorisé.</p>
          ) : (
            <ul className="space-y-2">
              {state.origins.map((origin) => (
                <li key={origin} className="flex items-center justify-between gap-2 text-xs">
                  <span className="break-all">{new URL(origin).hostname}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      void act(async () => {
                        await chrome.permissions.remove({ origins: [origin] })
                        return send('status')
                      })
                    }}
                  >
                    Retirer
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {!state.pendingOrigin && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault()
                grant(site)
              }}
            >
              <label className="block space-y-2 text-sm">
                <span>Adresse du fournisseur</span>
                <Input
                  type="url"
                  value={site}
                  placeholder="https://fournisseur.fr"
                  disabled={busy}
                  onChange={(event) => setSite(event.target.value)}
                />
              </label>
              <Button type="submit" size="sm" variant="outline" disabled={busy || !site.trim()}>
                Autoriser le site
              </Button>
            </form>
          )}
        </section>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <footer className="text-xs text-muted-foreground">
        v{chrome.runtime.getManifest().version} · Chrome garde vos sessions fournisseur.{' '}
        <a
          className="underline underline-offset-4"
          target="_blank"
          rel="noreferrer"
          href="https://pegolotti-assistance.pegolotti.chatgpt.site/extension-chrome/confidentialite/"
        >
          Confidentialité
        </a>
      </footer>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Popup />)
