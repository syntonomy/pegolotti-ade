import { Copy, Globe, Unplug } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { SecuritySurface } from '@/components/ui/security-surface'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useMountedGuard } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useAppStore } from '@/store'
import type {
  PegolottiBrowserExtensionMode,
  PegolottiBrowserExtensionStatus
} from '../../../../shared/pegolotti-browser-extension'

type Api = NonNullable<Window['api']['pegolotti']>['browserExtension']
type Pairing = Awaited<ReturnType<Api['createPairing']>> & { previousDeviceId: string | null }

export function PegolottiBrowserExtensionCard({ api }: { api: Api }): React.JSX.Element | null {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  return profileId && api ? <BrowserExtensionConnection key={profileId} api={api} /> : null
}

function BrowserExtensionConnection({ api }: { api: Api }): React.JSX.Element {
  const t = useTranslate()
  const headingId = useId()
  const modeId = useId()
  const mounted = useMountedGuard()
  const generation = useRef(0)
  const [status, setStatus] = useState<PegolottiBrowserExtensionStatus | null>(null)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [pending, setPending] = useState<'mode' | 'pair' | 'revoke' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [readFailed, setReadFailed] = useState(false)

  useEffect(() => {
    let active = pending === null
    let refreshing = false
    const refresh = async (): Promise<void> => {
      if (!active || refreshing) {
        return
      }
      refreshing = true
      const request = ++generation.current
      try {
        const next = await api.status()
        if (active && request === generation.current) {
          setStatus(next)
          setReadFailed(false)
          setPairing((current) =>
            next.connected && next.device?.id !== current?.previousDeviceId ? null : current
          )
        }
      } catch {
        if (active && request === generation.current) {
          setReadFailed(true)
        }
      }
      refreshing = false
    }
    if (active) {
      void refresh()
    }
    const stopRefresh = installWindowVisibilityInterval({
      run: () => void refresh(),
      intervalMs: 2500,
      slowWhileUnfocused: true
    })
    return () => {
      active = false
      stopRefresh()
    }
  }, [api, pending])

  useEffect(() => {
    if (!pairing) {
      return
    }
    const timer = setTimeout(() => setPairing(null), Math.max(0, pairing.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [pairing])

  async function perform(action: 'pair' | 'revoke' | PegolottiBrowserExtensionMode) {
    const request = ++generation.current
    setPending(action === 'pair' || action === 'revoke' ? action : 'mode')
    setError(null)
    try {
      if (action === 'pair') {
        const next = await api.createPairing()
        if (mounted() && request === generation.current) {
          setPairing({ ...next, previousDeviceId: status?.device?.id ?? null })
        }
      } else {
        const next = await (action === 'revoke' ? api.revoke() : api.setMode(action))
        if (mounted() && request === generation.current) {
          setStatus(next)
          setPairing(null)
        }
      }
    } catch {
      if (mounted() && request === generation.current) {
        setError(
          t('pegolotti.browserExtension.actionFailed', 'The browser settings could not be updated.')
        )
      }
    }
    if (mounted()) {
      setPending(null)
    }
  }

  async function copyCode(): Promise<void> {
    if (!pairing) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(pairing.code)
      toast.success(t('pegolotti.browserExtension.codeCopied', 'Pairing code copied.'))
    } catch {
      setError(t('pegolotti.browserExtension.copyFailed', 'The pairing code could not be copied.'))
    }
  }

  const disabled = pending !== null || !status
  return (
    <SecuritySurface>
      <section aria-labelledby={headingId} className="space-y-3">
        <h2 id={headingId} className="text-base font-semibold">
          {t('pegolotti.browserExtension.heading', 'Supplier browser')}
        </h2>
        <Card size="sm">
          <CardContent>
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground">
                  <Globe aria-hidden="true" className="size-4" />
                </span>
                <p className="text-sm text-muted-foreground">
                  {t(
                    'pegolotti.browserExtension.description',
                    'Choose the browser used to connect to suppliers in this profile.'
                  )}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor={modeId}>{t('pegolotti.browserExtension.mode', 'Browser')}</Label>
                <Select
                  value={status?.mode ?? 'pegolotti'}
                  disabled={disabled}
                  onValueChange={(mode) => {
                    if (mode === 'pegolotti' || mode === 'extension') {
                      void perform(mode)
                    }
                  }}
                >
                  <SelectTrigger id={modeId} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pegolotti">
                      {t('pegolotti.browserExtension.nativeMode', 'Pegolotti browser')}
                    </SelectItem>
                    <SelectItem value="extension" disabled={!status?.available}>
                      {t('pegolotti.browserExtension.extensionMode', 'My browser (extension)')}
                    </SelectItem>
                  </SelectContent>
                </Select>
                {pending === 'mode' && <LoadingSpinner />}
              </div>
              {status?.available && status.mode === 'extension' && (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    {t(
                      'pegolotti.browserExtension.sessions',
                      'Supplier sessions stay in your browser. Allow access to each supplier in the extension. When Chrome is closed, Pegolotti uses its own window instead.'
                    )}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Badge variant="outline" role="status">
                      {status.connected
                        ? t('pegolotti.browserExtension.connected', 'Extension connected')
                        : status.device
                          ? t(
                              'pegolotti.browserExtension.offline',
                              'Chrome disconnected · Pegolotti window in use'
                            )
                          : t('pegolotti.browserExtension.notPaired', 'Extension not paired')}
                    </Badge>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" disabled={disabled} onClick={() => void perform('pair')}>
                        {pending === 'pair' && <LoadingSpinner />}
                        {t('pegolotti.browserExtension.pair', 'Generate pairing code')}
                      </Button>
                      {status.device && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={disabled}
                          onClick={() => void perform('revoke')}
                        >
                          {pending === 'revoke' ? (
                            <LoadingSpinner />
                          ) : (
                            <Unplug aria-hidden="true" />
                          )}
                          {t('pegolotti.browserExtension.revoke', 'Disconnect extension')}
                        </Button>
                      )}
                    </div>
                  </div>
                  {status.device && (
                    <p className="text-xs text-muted-foreground">{status.device.name}</p>
                  )}
                  {pairing && (
                    <div className="space-y-2 rounded-md border p-3">
                      <p className="text-sm text-muted-foreground">
                        {t(
                          'pegolotti.browserExtension.pairInstructions',
                          'Paste this code in the Pegolotti extension menu in Chrome. It grants access to this profile and expires after a few minutes.'
                        )}
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => void copyCode()}
                      >
                        <Copy aria-hidden="true" />
                        {t('pegolotti.browserExtension.copyCode', 'Copy pairing code')}
                      </Button>
                    </div>
                  )}
                </div>
              )}
              {!status && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t('pegolotti.browserExtension.loading', 'Checking browser connection…')}
                </p>
              )}
              {status && !status.available && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t(
                    'pegolotti.browserExtension.unavailable',
                    'The browser connection is unavailable in this profile.'
                  )}
                </p>
              )}
              {(error || readFailed) && (
                <p role="alert" className="break-words text-sm text-destructive">
                  {error ||
                    t(
                      'pegolotti.browserExtension.readFailed',
                      'Could not read the browser status.'
                    )}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </section>
    </SecuritySurface>
  )
}
