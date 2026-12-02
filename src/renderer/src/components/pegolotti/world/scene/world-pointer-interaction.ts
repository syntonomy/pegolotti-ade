import * as THREE from 'three'
import type { createWorldActor } from './world-actors'

type Actors = ReadonlyMap<string, Pick<ReturnType<typeof createWorldActor>, 'root'>>

export function bindWorldPointerInteraction(
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
  monitorImage: THREE.Object3D,
  actors: Actors,
  onOpenBrowser?: () => boolean,
  onOpenActor?: (id: string) => void
): () => void {
  const raycaster = new THREE.Raycaster()
  let pointerDown: PointerEvent | null = null

  function onPointerDown(event: PointerEvent) {
    pointerDown = event.button === 0 ? event : null
  }

  function onPointerUp(event: PointerEvent) {
    const down = pointerDown
    pointerDown = null
    if (
      !down ||
      down.pointerId !== event.pointerId ||
      Math.hypot(down.clientX - event.clientX, down.clientY - event.clientY) > 5
    ) {
      return
    }
    const rect = canvas.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const y = 1 - ((event.clientY - rect.top) / rect.height) * 2
    raycaster.setFromCamera(new THREE.Vector2(x, y), camera)
    if (
      monitorImage.visible &&
      raycaster.intersectObject(monitorImage, false).length > 0 &&
      onOpenBrowser?.()
    ) {
      return
    }
    if (onOpenActor) {
      const id = getWorldActorUnderPointer(actors, raycaster)
      if (id) {
        onOpenActor(id)
      }
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointerup', onPointerUp)
  return () => {
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointerup', onPointerUp)
  }
}

function getWorldActorUnderPointer(actors: Actors, raycaster: THREE.Raycaster): string | undefined {
  let closestId: string | undefined
  let distance = Infinity
  for (const [id, { root }] of actors) {
    if (!root.visible) {
      continue
    }
    const hit = raycaster.intersectObject(root, true)[0]
    if (hit && hit.distance < distance) {
      distance = hit.distance
      closestId = id
    }
  }
  return closestId
}
