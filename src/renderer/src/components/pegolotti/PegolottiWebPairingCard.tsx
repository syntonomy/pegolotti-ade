import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useMobilePairingDevicePolling } from '@/components/mobile/pairing/mobile-pairing-device-polling'
import { MobilePairedDevicesSection } from '@/components/settings/mobile/pairing/MobilePairedDevicesSection'
import type {
  PegolottiWebDevice,
  PegolottiWebPairing,
  PegolottiWebPairingAvailability,
  PegolottiWebPairingTarget
} from '../../../../shared/pegolotti-web'

export function PegolottiWebPairingCard({
  api,
  focusRequest
}: {
  api: NonNullable<Window['api']['pegolotti']>
  focusRequest?: number
}): React.JSX.Element {
  const [available, setAvailable] = useState<PegolottiWebPairingAvailability | null>(null)
  const [pairing, setPairing] = useState<
    | (PegolottiWebPairing & { target: PegolottiWebPairingTarget; deviceCountAtQr: number | null })
    | null
  >(null)
  const [devices, setDevices] = useState<PegolottiWebDevice[] | null>(null)
  const [deviceListError, setDeviceListError] = useState(false)
  const [revokingDeviceId, setRevokingDeviceId] = useState<string | null>(null)
  const [pendingTarget, setPendingTarget] = useState<PegolottiWebPairingTarget | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const listRequest = useRef(0)
  const mounted = useMountedRef()

  const refreshDevices = useCallback(async (): Promise<void> => {
    const request = ++listRequest.current
    try {
      const list = await api.listWebDevices()
      if (mounted.current && request === listRequest.current) {
        setDevices(list)
        setDeviceListError(false)
      }
    } catch {
      if (mounted.current && request === listRequest.current) {
        setDeviceListError(true)
      }
    }
  }, [api, mounted])

  useEffect(() => {
    let active = true
    void api.getWebPairingAvailability().then(
      (availability) => {
        if (active) {
          setAvailable(availability)
        }
      },
      () => {
        if (active) {
          setAvailable({ local: false, otherDevice: false })
        }
      }
    )
    return () => {
      active = false
    }
  }, [api])

  useEffect(() => {
    void refreshDevices()
  }, [refreshDevices])

  useEffect(() => {
    if (focusRequest) {
      heading.current?.focus()
    }
  }, [focusRequest])

  useMobilePairingDevicePolling({
    deviceCountAtQr: pairing?.deviceCountAtQr ?? null,
    currentDeviceCount: devices?.length ?? 0,
    loadDevices: refreshDevices
  })

  useEffect(() => {
    if (pairing) {
      const timer = window.setTimeout(
        () => {
          setPairing(null)
          setNotice('Le lien a expiré. Générez un nouveau lien pour jumeler votre navigateur.')
        },
        Math.max(0, pairing.expiresAt - Date.now())
      )
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [pairing])

  async function generate(target: PegolottiWebPairingTarget): Promise<void> {
    setPendingTarget(target)
    setNotice(null)
    setError(null)
    setPairing(null)
    try {
      const offer = await api.createWebPairing(target)
      setPairing({ ...offer, target, deviceCountAtQr: devices?.length ?? null })
    } catch {
      setError('Le lien de jumelage n’a pas pu être généré. Réessayez.')
    } finally {
      setPendingTarget(null)
    }
  }

  async function copyLink(url: string): Promise<void> {
    setError(null)
    try {
      await window.api.ui.writeClipboardText(url)
      setNotice('Lien copié.')
    } catch {
      setError('Le lien n’a pas pu être copié. Réessayez.')
    }
  }

  async function openLink(url: string): Promise<void> {
    setError(null)
    try {
      await window.api.shell.openUrl(url)
    } catch {
      setError('Le navigateur n’a pas pu être ouvert. Vous pouvez copier le lien.')
    }
  }

  async function revoke(deviceId: string): Promise<void> {
    setRevokingDeviceId(deviceId)
    setNotice(null)
    setError(null)
    try {
      if (!(await api.revokeWebDevice(deviceId))) {
        setError('Cet appareil n’a pas pu être retiré.')
        await refreshDevices()
        return
      }
      setDevices((current) => current?.filter((device) => device.deviceId !== deviceId) ?? null)
      setNotice('Appareil retiré.')
      await refreshDevices()
    } catch {
      setError('Cet appareil n’a pas pu être retiré. Réessayez.')
    } finally {
      setRevokingDeviceId(null)
    }
  }

  return (
    <section aria-labelledby="pegolotti-connection-web" className="space-y-3">
      <h2
        id="pegolotti-connection-web"
        ref={heading}
        tabIndex={-1}
        className="text-base font-semibold"
      >
        Compagnon web
      </h2>
      <Card size="sm">
        <CardContent className="space-y-3 px-4">
          {available?.local || available?.otherDevice ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground">
                  <Monitor aria-hidden="true" className="size-4" />
                </span>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold">Pegolotti dans votre navigateur</h3>
                  <p className="text-sm text-muted-foreground">
                    Retrouvez l’Assistant et vos données d’achat dans un navigateur compatible.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {available.local && (
                  <Button
                    size="sm"
                    onClick={() => void generate('local')}
                    disabled={pendingTarget !== null}
                  >
                    {pendingTarget === 'local' && <LoadingSpinner />}
                    Générer le lien de jumelage
                  </Button>
                )}
                {available.otherDevice && (
                  <Button
                    size="sm"
                    variant={available.local ? 'outline' : 'default'}
                    onClick={() => void generate('other-device')}
                    disabled={pendingTarget !== null}
                  >
                    {pendingTarget === 'other-device' && <LoadingSpinner />}
                    Pour un autre appareil
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground" role="status">
              {available === null
                ? 'Vérification de l’accès web…'
                : 'Le serveur web local de Pegolotti est indisponible.'}
            </p>
          )}
          {pairing ? (
            <div className="flex flex-wrap items-center gap-3">
              {pairing.qrDataUrl && (
                <img
                  src={pairing.qrDataUrl}
                  className="size-40 max-w-full rounded-md border bg-background object-contain p-2"
                  alt="Code QR de jumelage Pegolotti"
                />
              )}
              <div className="space-y-2">
                {pairing.target === 'other-device' && (
                  <p className="text-sm text-muted-foreground">
                    Ouvrez ce lien depuis l’appareil à jumeler.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {pairing.target === 'local' && (
                    <Button size="sm" variant="outline" onClick={() => void openLink(pairing.url)}>
                      <ExternalLink aria-hidden="true" />
                      Ouvrir dans le navigateur
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => void copyLink(pairing.url)}>
                    <Copy aria-hidden="true" />
                    Copier le lien
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
          <div className="space-y-2 border-t pt-3">
            {devices && (
              <MobilePairedDevicesSection
                devices={devices}
                hasQrCode={Boolean(pairing?.qrDataUrl)}
                onRevokeDevice={(deviceId) => void revoke(deviceId)}
                revokingDeviceId={revokingDeviceId}
              />
            )}
            {devices === null && !deviceListError && (
              <p className="text-sm text-muted-foreground" role="status">
                Chargement des appareils…
              </p>
            )}
            {deviceListError && (
              <div
                className="flex flex-wrap items-center gap-2 text-sm text-destructive"
                role="alert"
              >
                Impossible de lire les appareils jumelés.
                <Button variant="outline" size="sm" onClick={() => void refreshDevices()}>
                  Réessayer
                </Button>
              </div>
            )}
          </div>
          {notice ? (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </section>
  )
}
