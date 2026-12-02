import { Suspense, useEffect, useEffectEvent, useRef, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PAIRING_INPUT_MAX_CHARACTERS } from '../../../../shared/remote-runtime/pairing/mobile-pairing-protocol-limits'
import {
  connectPegolottiWeb,
  forgetPegolottiWebPairing,
  isPegolottiWebSecure,
  PEGOLOTTI_WEB_PAIRING_STORAGE_KEY,
  PegolottiWebPairingError,
  readPegolottiWebPairing,
  type PegolottiWebPairing,
  type PegolottiWebSession
} from './pegolotti-web-pairing'

const PegolottiWebApp = lazy(() => import('../pegolotti/PegolottiWebApp'))

export function PegolottiWebRoot({ initialCode }: { initialCode: string }): React.JSX.Element {
  const [code, setCode] = useState(initialCode)
  const [saved, setSaved] = useState(readPegolottiWebPairing)
  const [session, setSession] = useState<PegolottiWebSession | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const active = useRef<PegolottiWebSession | null>(null)

  async function connect(input: string | PegolottiWebPairing): Promise<void> {
    if (pending.current) {
      return
    }
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError(null)
    let connected: PegolottiWebSession | undefined
    const onDeviceRevoked = (): void => {
      if (
        request.signal.aborted ||
        (pending.current !== request && (!connected || active.current !== connected))
      ) {
        return
      }
      if (pending.current === request) {
        pending.current = null
      }
      request.abort()
      disconnect()
      setBusy(false)
      setError('Ce jumelage a été retiré. Générez un nouveau code dans Connexions sur le bureau.')
    }
    try {
      const next = await connectPegolottiWeb(input, request.signal, onDeviceRevoked)
      connected = next
      if (request.signal.aborted) {
        next.client.close()
        return
      }
      if (saved && saved.id !== next.pairing.id) {
        void forgetPegolottiWebPairing(saved).catch(() => {})
      }
      active.current = next
      setSession(next)
      setSaved(next.remembered ? next.pairing : null)
      setCode('')
    } catch (failure) {
      if (!request.signal.aborted) {
        setError(
          failure instanceof PegolottiWebPairingError
            ? failure.message
            : 'Connexion impossible. Laissez Pegolotti ouvert sur le bureau, puis réessayez ou générez un nouveau code de jumelage.'
        )
      }
    } finally {
      if (pending.current === request) {
        pending.current = null
      }
      if (!request.signal.aborted) {
        setBusy(false)
      }
    }
  }

  function disconnect(): void {
    const previous = active.current
    active.current = null
    previous?.client.close()
    setSession(null)
    setSaved(null)
    setCode('')
    setError(null)
    if (previous?.remembered) {
      void forgetPegolottiWebPairing(previous.pairing).catch(() => {})
    }
  }

  const resume = useEffectEvent(() => {
    if (saved && !initialCode) {
      void connect(saved)
    }
  })
  const followBrowserPairing = useEffectEvent((event: StorageEvent) => {
    if (
      event.key === PEGOLOTTI_WEB_PAIRING_STORAGE_KEY &&
      active.current?.remembered &&
      readPegolottiWebPairing()?.id !== active.current.pairing.id
    ) {
      disconnect()
    }
  })
  useEffect(() => {
    resume()
    const onStorage = (event: StorageEvent) => followBrowserPairing(event)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('storage', onStorage)
      pending.current?.abort()
      pending.current = null
      active.current?.client.close()
      active.current = null
    }
  }, [])

  if (session) {
    return (
      <Suspense fallback={<div className="min-h-dvh bg-background" />}>
        <PegolottiWebApp
          key={session.pairing.id}
          client={session.client}
          onDisconnect={disconnect}
        />
      </Suspense>
    )
  }

  const secure = isPegolottiWebSecure()
  const canSubmit = secure && !busy && Boolean(code.trim() || saved)
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-6 text-foreground">
      <form
        className="flex w-full max-w-md flex-col gap-5 rounded-lg border border-border bg-card p-5 shadow-sm"
        onSubmit={(event) => {
          event.preventDefault()
          const input = code.trim() || saved
          if (canSubmit && input) {
            void connect(input)
          }
        }}
      >
        <div className="flex items-start gap-3">
          <img
            src="/assets/pegolotti-pwa-icon.png"
            alt="Pegolotti"
            className="size-10 shrink-0 rounded-md"
          />
          <div>
            <h1 className="text-lg font-semibold">Jumeler cet appareil</h1>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              {secure
                ? 'Associez cet appareil au bureau avec un code Pegolotti Web.'
                : 'Ouvrez le lien de jumelage depuis Pegolotti sur cet ordinateur.'}
            </p>
          </div>
        </div>
        {secure && (
          <div className="grid gap-2">
            <Label htmlFor="pegolotti-web-pairing">Code de jumelage</Label>
            <Input
              id="pegolotti-web-pairing"
              type="password"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              maxLength={PAIRING_INPUT_MAX_CHARACTERS}
              className="text-base"
            />
          </div>
        )}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        {secure && (
          <div className="flex flex-wrap justify-end gap-2">
            {saved && code.trim() && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void connect(saved)}
              >
                Garder le jumelage existant
              </Button>
            )}
            <Button type="submit" disabled={!canSubmit}>
              {busy
                ? 'Connexion…'
                : code.trim()
                  ? 'Jumeler cet appareil'
                  : 'Reprendre la connexion'}
            </Button>
          </div>
        )}
      </form>
    </main>
  )
}
