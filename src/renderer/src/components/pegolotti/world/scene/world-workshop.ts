import * as THREE from 'three'
import { worldRoleStations, type PegolottiWorldRoleStation } from '../world-role-stations'
import type { WorldModels } from './world-assets'
import { homeActorPosition } from './world-layout'
import { placeWorldMonitor } from './world-monitor'

type Furniture = {
  nodes: readonly string[]
  x?: number
  y?: number
  z?: number
  scale?: number
}

const furnitureByOffice: Record<
  NonNullable<PegolottiWorldRoleStation['office']>,
  readonly Furniture[]
> = {
  document: [{ nodes: ['Desk', 'Document'] }],
  catalog: [
    { nodes: ['ShelfMiddle'] },
    { nodes: ['ProductLabels'], x: 0.24, y: 1.04, z: -0.75, scale: 0.72 }
  ],
  calculation: [{ nodes: ['Desk', 'ConfirmPanel'] }],
  cart: [
    { nodes: ['Desk', 'ConfirmPanel'] },
    { nodes: ['CartLoad', 'CartHandle'], x: 1.14, z: 0.36, scale: 0.52 }
  ],
  browser: [{ nodes: ['Desk', 'Keyboard'] }],
  storage: [
    { nodes: ['ShelfMiddle'], x: -0.5 },
    { nodes: ['ScanStation', 'Scanner'], x: 0.8 },
    { nodes: ['Parcel'], x: -0.62, y: 0.18, z: -0.86, scale: 0.68 }
  ]
}

export function placeWorldWorkshop(scene: THREE.Scene, models: WorldModels) {
  const workshop = new THREE.Group()
  const stations = new Map<number, THREE.Group>()
  scene.add(workshop)

  for (const { slot, office } of worldRoleStations) {
    if (office) {
      const station = new THREE.Group()
      station.position.copy(homeActorPosition(slot))
      for (const { nodes, x = 0, y = 0, z = 0, scale = 1 } of furnitureByOffice[office]) {
        const furniture = new THREE.Group()
        furniture.position.set(x, y, z)
        furniture.rotation.y = Math.PI
        furniture.scale.setScalar(scale)
        for (const name of nodes) {
          const source =
            name === 'Parcel' ? models.parcel.scene : models.context.scene.getObjectByName(name)
          if (source) {
            const prop = source.clone(true)
            prop.visible = true
            furniture.add(prop)
          }
        }
        station.add(furniture)
      }
      stations.set(slot, station)
      workshop.add(station)
    }
  }

  const monitor = placeWorldMonitor(workshop, models.context, { x: 0, z: 0 })
  monitor.desk.visible = false
  return {
    monitor,
    showStation(slot: number | null | undefined) {
      for (const [stationSlot, station] of stations) {
        station.visible = slot === undefined || stationSlot === slot
      }
    },
    dispose() {
      monitor.dispose()
      workshop.removeFromParent()
    }
  }
}
