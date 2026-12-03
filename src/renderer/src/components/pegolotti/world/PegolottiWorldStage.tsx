import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { Box, ExternalLink, Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import type { PegolottiSupplierDirectoryEntry } from '../../../../../shared/pegolotti'
import type {
  PegolottiWorld,
  PegolottiWorldActor,
  PegolottiWorldContext
} from './scene/pegolotti-world'
import { useTranslate } from '@/i18n/use-translate'

function WorldBrowserFrame({ frame, overlay }: { frame: HTMLCanvasElement; overlay: boolean }) {
  const t = useTranslate()
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    host.current?.appendChild(frame)
    return () => frame.remove()
  }, [frame])
  return (
    <div
      ref={host}
      role="img"
      aria-label={t('pegolotti.desktop.6904cf5f4bbd', 'Live browser preview')}
      className={cn(
        'grid place-items-center overflow-hidden border-border [&>canvas]:block [&>canvas]:max-w-full [&>canvas]:object-contain',
        overlay
          ? 'pointer-events-none absolute right-3 top-3 w-64 max-w-[55%] rounded-lg border bg-card shadow-sm [&>canvas]:max-h-40'
          : 'max-h-72 border-t bg-muted/30 [&>canvas]:max-h-72'
      )}
    />
  )
}

export function PegolottiWorldStage({
  actors,
  suppliers,
  selectedId,
  context,
  browserFrame,
  portalSupplierName,
  basketCatalogue,
  openPage,
  openActor
}: {
  actors: readonly PegolottiWorldActor[]
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  selectedId: string | null
  context?: PegolottiWorldContext
  browserFrame: HTMLCanvasElement | null
  portalSupplierName?: string
  basketCatalogue?: true
  openPage: (() => void) | null
  openActor: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const host = useRef<HTMLDivElement>(null)
  const world = useRef<PegolottiWorld | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [inspection, setInspection] = useState<{
    actorId: string
    frame: HTMLCanvasElement
  } | null>(null)
  const inspecting =
    inspection !== null && inspection.actorId === selectedId && inspection.frame === browserFrame
  const syncActors = useEffectEvent((scene: PegolottiWorld) => {
    if (context) {
      scene.setActors(actors, selectedId, context)
    } else {
      scene.setActors(actors, selectedId)
    }
  })
  const syncInitialState = useEffectEvent((scene: PegolottiWorld) => {
    scene.setSuppliers(suppliers)
    syncActors(scene)
    scene.setBrowserFrame(browserFrame)
    scene.inspectBrowser(inspecting)
  })
  const openBrowserScreen = useEffectEvent(() => {
    if (!(selectedId && browserFrame)) {
      return false
    }
    setInspection({ actorId: selectedId, frame: browserFrame })
    return true
  })
  const selectActor = useEffectEvent(openActor)

  useEffect(() => {
    const element = host.current
    if (!element) {
      return
    }
    const lifecycle = new AbortController()
    void loadWorldScene()
      .then(({ createPegolottiWorld }) => {
        if (!lifecycle.signal.aborted) {
          return createPegolottiWorld(element, {
            signal: lifecycle.signal,
            onOpenBrowser: () => openBrowserScreen(),
            onOpenActor: (id) => selectActor(id),
            onGraphicsUnavailable: () => setStatus('unavailable'),
            onGraphicsRestored: () => setStatus('ready')
          })
        }
        return undefined
      })
      .then((scene) => {
        if (lifecycle.signal.aborted) {
          scene?.dispose()
        } else if (scene) {
          world.current = scene
          syncInitialState(scene)
          setStatus('ready')
        }
      })
      .catch(() => {
        if (!lifecycle.signal.aborted) {
          world.current?.dispose()
          world.current = null
          setStatus('unavailable')
        }
      })
    return () => {
      lifecycle.abort()
      world.current?.dispose()
      world.current = null
    }
  }, [])

  useLayoutEffect(() => {
    world.current?.setSuppliers(suppliers)
  }, [suppliers])

  useLayoutEffect(() => {
    const scene = world.current
    if (scene) {
      syncActors(scene)
      scene.setBrowserFrame(browserFrame)
      scene.inspectBrowser(inspecting)
    }
  }, [actors, selectedId, context, browserFrame, inspecting])

  return (
    <>
      <div className="relative">
        <div
          ref={host}
          aria-hidden="true"
          data-pegolotti-world={status}
          className={cn(
            'w-full overflow-hidden [&>canvas]:block',
            status === 'unavailable' ? 'hidden' : 'aspect-video min-h-48 max-h-[min(54vh,33rem)]'
          )}
        />
        {browserFrame && (status !== 'ready' || !inspecting) && (
          <WorldBrowserFrame frame={browserFrame} overlay={status !== 'unavailable'} />
        )}
      </div>
      {status !== 'ready' && (
        <p
          role="status"
          className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground"
        >
          {status === 'loading' ? (
            <LoadingSpinner className="size-4" />
          ) : (
            <Box className="size-4" />
          )}
          {status === 'loading'
            ? t('pegolotti.desktop.ba2af408f1ee', 'Loading scene…')
            : t('pegolotti.desktop.d47414f55b04', '3D view unavailable on this computer.')}
        </p>
      )}
      {(openPage || browserFrame) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <Monitor aria-hidden="true" className="size-4" />
            {portalSupplierName
              ? t('pegolotti.desktop.9a2e952e9978', '{{value0}} {{value1}} live', {
                  value0: basketCatalogue ? 'Catalogue' : 'Portail',
                  value1: portalSupplierName
                })
              : browserFrame
                ? t('pegolotti.desktop.04e3277aecb5', 'Live browser')
                : t('pegolotti.desktop.fd0fd04c32e9', 'Assistant tab')}
          </span>
          <div className="flex flex-wrap gap-2">
            {browserFrame && selectedId && status === 'ready' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setInspection(inspecting ? null : { actorId: selectedId, frame: browserFrame })
                }
              >
                {inspecting
                  ? t('pegolotti.desktop.066b78192d3b', 'Return to scene')
                  : t('pegolotti.desktop.307afdcbc1e4', 'Expand screen')}
              </Button>
            )}
            {openPage && (
              <Button type="button" size="sm" variant="ghost" onClick={openPage}>
                {t('pegolotti.desktop.8b7446b5740a', 'Open tab')}{' '}
                <ExternalLink aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  )
}

function loadWorldScene() {
  return import('./scene/pegolotti-world')
}
