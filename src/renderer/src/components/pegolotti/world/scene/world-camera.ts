import * as THREE from 'three'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { PegolottiLiveSupplierId } from '../../../../../../shared/pegolotti'
import { homeActorPosition } from './world-layout'
import type { placeSupplierDistrict } from './world-supplier-district'

export type PegolottiWorldContext = {
  stationSlot?: number
  supplierId?: PegolottiLiveSupplierId
  participants: ReadonlySet<string>
}

type Overview = { centerZ: number; depth: number }

function frameWorldView(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  view: Overview | THREE.Vector3 | THREE.Object3D,
  closeStation: boolean
): void {
  controls.minDistance = view instanceof THREE.Object3D ? 0.65 : 2
  if (view instanceof THREE.Vector3) {
    controls.target.copy(view).add(new THREE.Vector3(0, 0.8, -1))
    camera.position
      .copy(controls.target)
      .add(closeStation ? new THREE.Vector3(2.6, 4.2, 6.5) : new THREE.Vector3(4.3, 6.6, 10.2))
  } else if (view instanceof THREE.Object3D) {
    view.updateWorldMatrix(true, false)
    const target = view.getWorldPosition(new THREE.Vector3())
    const facing = new THREE.Vector3(0, 0, 1).transformDirection(view.matrixWorld)
    camera.position.copy(target).addScaledVector(facing, 1.03)
    camera.position.add(new THREE.Vector3(0.07, 0.04, 0))
    controls.target.copy(target)
  } else {
    const rise = 20 + view.depth * 0.65
    controls.maxDistance = Math.max(56, rise + 24)
    camera.position.set(3, rise, 26 + view.centerZ + view.depth * 0.23)
    controls.target.set(0, 0, view.centerZ)
  }
  controls.update()
}

export function worldCamera(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  district: Pick<ReturnType<typeof placeSupplierDistrict>, 'overview' | 'position'>
) {
  let focusId: string | undefined
  let following: THREE.Object3D | undefined
  const followedPosition = new THREE.Vector3()
  const delta = new THREE.Vector3()
  frameWorldView(camera, controls, district.overview(), false)

  return {
    focus(
      context: PegolottiWorldContext | undefined,
      actor: THREE.Object3D | undefined,
      browser: THREE.Object3D | undefined,
      force: boolean
    ) {
      const nextFocus = browser?.uuid ?? actor?.uuid
      if (focusId === nextFocus && !force) {
        return
      }
      focusId = nextFocus
      following = browser ? undefined : actor
      if (following) {
        followedPosition.copy(following.position)
      }
      const location = context?.supplierId
        ? district.position(context.supplierId)
        : context?.stationSlot === undefined
          ? undefined
          : homeActorPosition(context.stationSlot)
      frameWorldView(
        camera,
        controls,
        browser ?? following?.position ?? location ?? district.overview(),
        context?.stationSlot !== undefined && context.supplierId === undefined
      )
    },
    follow() {
      if (following) {
        delta.copy(following.position).sub(followedPosition)
        camera.position.add(delta)
        controls.target.add(delta)
        followedPosition.copy(following.position)
      }
    }
  }
}
