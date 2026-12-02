import { useLayoutEffect, useState } from 'react'
import { useAppStore } from '@/store'
import type { PegolottiPortalSupplierId } from '../../../../../shared/pegolotti-portal-preview'

const FRAME_INTERVAL_MS = 250
type Preview = { canvas: HTMLCanvasElement; supplierName: string; basketCatalogue?: true }

export function usePegolottiPortalPreview(
  botId: string | undefined,
  basketSupplier?: PegolottiPortalSupplierId | null
): Preview | null {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const sourceKey =
    profileId && botId
      ? JSON.stringify([profileId, botId, basketSupplier ?? '', basketSupplier === null])
      : null
  const [shown, setShown] = useState<(Preview & { key: string }) | null>(null)

  useLayoutEffect(() => {
    const preview = window.api?.pegolotti?.portalPreview
    if (!sourceKey || !preview || !botId) {
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = 0
    canvas.height = 0
    const context = canvas.getContext('2d')
    if (!context) {
      return
    }

    let stopped = false
    let takingFrame = false
    let pending: number | undefined
    let generation = 0

    const clear = (): void => {
      generation += 1
      if (canvas.width) {
        canvas.width = 0
        canvas.height = 0
        canvas.dispatchEvent(new Event('change'))
        setShown((current) => (current?.canvas === canvas ? null : current))
      }
    }
    const visible = (): boolean => {
      const state = useAppStore.getState()
      return (
        !stopped &&
        document.visibilityState === 'visible' &&
        !state.orcaProfileSwitching &&
        state.activeOrcaProfileId === profileId
      )
    }

    const takeFrame = async (): Promise<void> => {
      const frameGeneration = generation
      const isCurrent = (): boolean => frameGeneration === generation && visible()
      try {
        const frame = await preview({ botId })
        if (!isCurrent()) {
          return
        }
        const matches =
          basketSupplier === undefined
            ? !frame?.basketCatalogue
            : frame?.basketCatalogue && frame.supplierId === basketSupplier
        if (!frame || !matches) {
          clear()
          return
        }
        const image = new Image()
        image.src = `data:image/jpeg;base64,${frame.jpegBase64}`
        await image.decode()
        if (!isCurrent()) {
          return
        }
        if (canvas.width !== image.naturalWidth || canvas.height !== image.naturalHeight) {
          canvas.width = image.naturalWidth
          canvas.height = image.naturalHeight
        }
        context.drawImage(image, 0, 0)
        canvas.dispatchEvent(new Event('change'))
        setShown((current) =>
          current?.canvas === canvas &&
          current.supplierName === frame.supplierName &&
          current.basketCatalogue === frame.basketCatalogue
            ? current
            : {
                key: sourceKey,
                canvas,
                supplierName: frame.supplierName,
                basketCatalogue: frame.basketCatalogue
              }
        )
      } catch {
        if (isCurrent()) {
          clear()
        }
      }
    }
    const schedule = (): void => {
      if (visible() && !takingFrame && pending === undefined) {
        pending = window.setTimeout(capture, FRAME_INTERVAL_MS)
      }
    }
    const capture = (): void => {
      pending = undefined
      if (visible()) {
        takingFrame = true
        void takeFrame().finally(() => {
          takingFrame = false
          schedule()
        })
      }
    }
    const suspend = (): void => {
      window.clearTimeout(pending)
      pending = undefined
      clear()
    }
    const visibilityChanged = (): void => {
      if (visible()) {
        schedule()
      } else {
        suspend()
      }
    }
    document.addEventListener('visibilitychange', visibilityChanged)
    capture()
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', visibilityChanged)
      suspend()
    }
  }, [basketSupplier, botId, profileId, sourceKey])

  return shown?.key === sourceKey ? shown : null
}
