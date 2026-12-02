import { Vector3 } from 'three'

const storesPerRow = 3
const storeSpacing = 10
const firstStoreZ = -3.4
const storeRowSpacing = 9.6
const entranceOffset = 4.1
const frontAisle = firstStoreZ + entranceOffset
const sideAisle = 16

export function supplierStorePosition(index: number): Vector3 {
  return new Vector3(
    ((index % storesPerRow) - 1) * storeSpacing,
    0,
    firstStoreZ - Math.floor(index / storesPerRow) * storeRowSpacing
  )
}

export function supplierActorPosition(index: number, lane: number): Vector3 {
  const point = supplierStorePosition(index)
  point.x += ((lane % 3) - 1) * 1.65
  point.z += entranceOffset + Math.floor(lane / 3) * 0.8
  return point
}

export function homeActorPosition(slot: number): Vector3 {
  return new Vector3(((slot % 7) - 3) * 2.2, 0, 6.7 + Math.floor(slot / 7) * 1.65)
}

export function worldWalkRoute(from: Vector3, to: Vector3): Vector3[] {
  if (Math.abs(from.z - to.z) < 0.1) {
    return [to]
  }
  // The side aisle reaches later rows without crossing through another shop.
  const backRowBound = frontAisle - storeRowSpacing * 0.45
  if (from.z < backRowBound || to.z < backRowBound) {
    return [new Vector3(sideAisle, 0, from.z), new Vector3(sideAisle, 0, to.z), to]
  }
  return [new Vector3(from.x, 0, frontAisle), new Vector3(to.x, 0, frontAisle), to]
}
