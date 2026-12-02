import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { PegolottiSupplierDirectoryEntry } from '../../../../../../shared/pegolotti'
import type { PegolottiWorldActor } from './world-actors'
import { bindWorldPointerInteraction } from './world-pointer-interaction'
import { disposeWorldModels, loadWorldModels } from './world-assets'
import { worldCamera, type PegolottiWorldContext } from './world-camera'
import { placeWorldCast } from './world-cast'
import { placeSupplierDistrict } from './world-supplier-district'
import { placeWorldWorkshop } from './world-workshop'

export type { PegolottiWorldActor } from './world-actors'
export type { PegolottiWorldContext } from './world-camera'

export type PegolottiWorld = {
  setActors(
    actors: readonly PegolottiWorldActor[],
    selectedId?: string | null,
    context?: PegolottiWorldContext
  ): void
  setSuppliers(suppliers: readonly PegolottiSupplierDirectoryEntry[]): void
  setBrowserFrame(canvas: HTMLCanvasElement | null): void
  inspectBrowser(expanded: boolean): void
  dispose(): void
}

type WorldOptions = {
  onOpenBrowser?: () => boolean
  onOpenActor?: (id: string) => void
  onGraphicsUnavailable?: () => void
  onGraphicsRestored?: () => void
  signal?: AbortSignal
}

export async function createPegolottiWorld(
  host: HTMLElement,
  {
    onOpenBrowser,
    onOpenActor,
    onGraphicsUnavailable,
    onGraphicsRestored,
    signal
  }: WorldOptions = {}
): Promise<PegolottiWorld> {
  signal?.throwIfAborted()
  const doc = host.ownerDocument
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' })
  const canvas = renderer.domElement
  const releaseRenderer = () => {
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }
  const models = await loadWorldModels(new URL('./pegolotti-world/', doc.baseURI), signal).catch(
    (error: unknown) => {
      releaseRenderer()
      throw error
    }
  )

  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none'
  canvas.setAttribute('aria-hidden', 'true')
  host.append(canvas)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#ecf1f1')
  scene.add(new THREE.HemisphereLight('#fffaf4', '#71848e', 2.3))
  const daylight = new THREE.DirectionalLight('#fff4dc', 2.7)
  daylight.position.set(-4, 9, 6)
  scene.add(daylight)

  let workshop: ReturnType<typeof placeWorldWorkshop>
  try {
    workshop = placeWorldWorkshop(scene, models)
  } catch (error) {
    disposeWorldModels(models)
    releaseRenderer()
    throw error
  }
  const { monitor } = workshop
  const district = placeSupplierDistrict(scene, models, doc)

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 180)
  const controls = new OrbitControls(camera, canvas)
  controls.maxPolarAngle = Math.PI * 0.48
  controls.enableDamping = true
  controls.dampingFactor = 0.13
  const cameraView = worldCamera(camera, controls, district)

  const cast = placeWorldCast(scene, models, district)
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
  let destinations: readonly PegolottiWorldActor[] = []
  let suppliers: readonly PegolottiSupplierDirectoryEntry[] = []
  let context: PegolottiWorldContext | undefined
  let selectedId: string | null = null
  let browserFrame: HTMLCanvasElement | null = null
  let browserExpanded = false
  let disposed = false
  let frameId = 0
  let lastFrame = 0
  let lossTimer: ReturnType<typeof setTimeout> | undefined
  let contextLost = renderer.getContext().isContextLost()
  let width = 0
  let height = 0
  let pixelRatio = 0
  let onScreen = false

  function resize(): boolean {
    const nextWidth = host.clientWidth
    const nextHeight = host.clientHeight
    if (!nextWidth || !nextHeight) {
      return false
    }
    const nextRatio = Math.min(window.devicePixelRatio || 1, 1.5)
    if (nextWidth !== width || nextHeight !== height || nextRatio !== pixelRatio) {
      width = nextWidth
      height = nextHeight
      pixelRatio = nextRatio
      renderer.setPixelRatio(nextRatio)
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
    }
    return true
  }

  function scheduleFrame() {
    if (!disposed && !frameId && onScreen && !doc.hidden && !contextLost && host.isConnected) {
      frameId = requestAnimationFrame(render)
    }
  }

  function stopFrame() {
    cancelAnimationFrame(frameId)
    frameId = 0
    lastFrame = 0
  }

  function render(time: number) {
    frameId = 0
    if (disposed || !onScreen || contextLost || doc.hidden || !resize()) {
      return
    }
    const reduced = motionPreference.matches
    const delta = lastFrame ? Math.min((time - lastFrame) / 1000, 0.075) : 1 / 60
    lastFrame = time
    for (const actor of cast.actors.values()) {
      actor.frame(delta, reduced)
    }
    cameraView.follow()
    controls.enableDamping = !reduced
    controls.update()
    renderer.render(scene, camera)
    if (!reduced) {
      scheduleFrame()
    }
  }

  function focusSelected(force = false) {
    cameraView.focus(
      context,
      selectedId ? cast.actors.get(selectedId)?.root : undefined,
      selectedId && browserExpanded && monitor.image.visible ? monitor.image : undefined,
      force
    )
  }

  function updateActors(refocus = false) {
    const places = new Map(suppliers.map((supplier) => [supplier.id, supplier]))
    for (const { worksite } of destinations) {
      if (worksite && !places.has(worksite.supplierId)) {
        places.set(worksite.supplierId, { id: worksite.supplierId, name: worksite.supplierName })
      }
    }
    const oldOverview = district.overview()
    const scopedSupplier = context?.supplierId
    const previousPosition = scopedSupplier && district.position(scopedSupplier)
    district.setSuppliers(Array.from(places.values()))
    district.show(context ? (context.supplierId ?? null) : undefined)
    workshop.showStation(context ? (context.stationSlot ?? null) : undefined)
    const target = cast.update(destinations, selectedId, context?.participants)
    const monitorMoved = target && monitor.moveTo(target)
    focusSelected(
      refocus ||
        (browserExpanded && monitorMoved) ||
        (!selectedId &&
          (oldOverview.depth !== district.overview().depth ||
            Boolean(scopedSupplier && previousPosition !== district.position(scopedSupplier))))
    )
    scheduleFrame()
  }

  function setActors(
    next: readonly PegolottiWorldActor[],
    selected: string | null = null,
    nextContext?: PegolottiWorldContext
  ) {
    const nextSelected = next.some(({ id }) => id === selected) ? selected : null
    const selectionChanged = selectedId !== nextSelected
    const refocus =
      (context === undefined) !== (nextContext === undefined) ||
      context?.stationSlot !== nextContext?.stationSlot ||
      (!nextSelected && context?.supplierId !== nextContext?.supplierId)
    context = nextContext
    destinations = next
    selectedId = nextSelected
    if (selectionChanged) {
      browserExpanded = false
      setBrowserFrame(null)
    }
    updateActors(refocus)
  }

  function setBrowserFrame(next: HTMLCanvasElement | null) {
    if (browserFrame === next) {
      return
    }
    browserFrame?.removeEventListener('change', refreshBrowserFrame)
    browserFrame = next
    browserFrame?.addEventListener('change', refreshBrowserFrame)
    refreshBrowserFrame()
  }

  function refreshBrowserFrame(): void {
    monitor.setFrame(selectedId ? browserFrame : null)
    monitor.desk.visible = monitor.image.visible
    focusSelected()
    scheduleFrame()
  }

  function onContextLost(event: Event) {
    event.preventDefault()
    contextLost = true
    canvas.style.visibility = 'hidden'
    stopFrame()
    clearTimeout(lossTimer)
    lossTimer = setTimeout(() => onGraphicsUnavailable?.(), 1500)
  }

  function onContextRestored() {
    contextLost = false
    canvas.style.visibility = ''
    clearTimeout(lossTimer)
    width = 0
    onGraphicsRestored?.()
    refreshBrowserFrame()
  }

  function onVisibilityChange() {
    if (doc.hidden || !onScreen) {
      stopFrame()
    } else {
      scheduleFrame()
    }
  }

  const observer = new ResizeObserver(scheduleFrame)
  observer.observe(host)
  const viewport = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting
    onVisibilityChange()
  })
  viewport.observe(host)
  controls.addEventListener('change', scheduleFrame)
  motionPreference.addEventListener('change', scheduleFrame)
  doc.addEventListener('visibilitychange', onVisibilityChange)
  const stopPointer = bindWorldPointerInteraction(
    canvas,
    camera,
    monitor.image,
    cast.actors,
    onOpenBrowser,
    onOpenActor
  )
  canvas.addEventListener('webglcontextlost', onContextLost)
  canvas.addEventListener('webglcontextrestored', onContextRestored)
  if (contextLost) {
    lossTimer = setTimeout(() => onGraphicsUnavailable?.(), 1500)
  }
  scheduleFrame()

  return {
    setActors,
    setSuppliers(next) {
      suppliers = next
      updateActors()
    },
    setBrowserFrame,
    inspectBrowser(expanded) {
      browserExpanded = expanded
      focusSelected()
      scheduleFrame()
    },
    dispose() {
      if (disposed) {
        return
      }
      disposed = true
      browserFrame?.removeEventListener('change', refreshBrowserFrame)
      stopFrame()
      clearTimeout(lossTimer)
      observer.disconnect()
      viewport.disconnect()
      doc.removeEventListener('visibilitychange', onVisibilityChange)
      motionPreference.removeEventListener('change', scheduleFrame)
      stopPointer()
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      controls.dispose()
      workshop.dispose()
      district.dispose()
      cast.dispose()
      destinations = []
      disposeWorldModels(models)
      releaseRenderer()
    }
  }
}
