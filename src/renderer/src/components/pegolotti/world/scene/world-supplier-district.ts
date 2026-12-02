import * as THREE from 'three'
import type {
  PegolottiLiveSupplierId,
  PegolottiSupplierDirectoryEntry
} from '../../../../../../shared/pegolotti'
import { cloneSupplierRoom, type WorldModels } from './world-assets'
import { supplierActorPosition, supplierStorePosition } from './world-layout'

type Storefront = {
  room: THREE.Group
  label: THREE.Sprite
  texture: THREE.CanvasTexture
  name: string
}

function nameTexture(doc: Document, name: string): THREE.CanvasTexture {
  const canvas = doc.createElement('canvas')
  canvas.width = 720
  canvas.height = 125
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#0c2130'
    ctx.beginPath()
    ctx.roundRect(9, 11, 702, 103, 23)
    ctx.fill()
    ctx.fillStyle = '#ffce29'
    ctx.fillRect(35, 47, 10, 31)
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 53px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(name, 374, 65, 598)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function placeSupplierDistrict(scene: THREE.Scene, models: WorldModels, doc: Document) {
  const districts = new Map<PegolottiLiveSupplierId, Storefront>()
  const slots = new Map<PegolottiLiveSupplierId, number>()
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(35, 0.2, 1),
    new THREE.MeshStandardMaterial({ color: 0xdce3df })
  )
  floor.position.y = -0.25
  scene.add(floor)
  floor.position.z = 2.3
  floor.scale.z = 23
  let centerZ = 1.8
  let depth = 0

  function remove({ room, label, texture }: Storefront): void {
    texture.dispose()
    label.material.dispose()
    room.removeFromParent()
  }

  return {
    setSuppliers(suppliers: readonly PegolottiSupplierDirectoryEntry[]) {
      for (const [id, storefront] of districts) {
        if (!suppliers.some((supplier) => supplier.id === id)) {
          remove(storefront)
          districts.delete(id)
        }
      }
      depth = 0
      for (const { id, name } of suppliers) {
        const old = districts.get(id)
        const slot = slots.get(id) ?? slots.size
        slots.set(id, slot)
        const position = supplierStorePosition(slot)
        depth = Math.max(depth, -position.z - 3.4)
        if (old?.name === name) {
          continue
        }
        if (old) {
          remove(old)
        }
        const room = new THREE.Group()
        room.position.copy(position)
        const model = cloneSupplierRoom(slot % 2 ? models.warehouse : models.market)
        model.scale.setScalar(0.6)
        const texture = nameTexture(doc, name)
        const label = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: texture, depthWrite: false, toneMapped: false })
        )
        label.position.set(0, 2.6, -2.95)
        label.scale.set(5.7, 1, 1)
        room.add(model, label)
        scene.add(room)
        districts.set(id, { room, label, texture, name })
      }
      centerZ = 1.8 - depth / 2
      floor.scale.z = 23 + depth
      floor.position.z = 2.3 - depth / 2
    },
    overview() {
      return { centerZ, depth }
    },
    show(only: PegolottiLiveSupplierId | null | undefined) {
      for (const [id, { room }] of districts) {
        room.visible = only === undefined || id === only
      }
    },
    position(id: PegolottiLiveSupplierId) {
      return districts.get(id)?.room.position
    },
    actorPosition(id: PegolottiLiveSupplierId, lane: number) {
      const slot = slots.get(id)
      return slot === undefined || !districts.has(id) ? null : supplierActorPosition(slot, lane)
    },
    dispose() {
      for (const storefront of districts.values()) {
        remove(storefront)
      }
      districts.clear()
      floor.geometry.dispose()
      floor.material.dispose()
      floor.removeFromParent()
    }
  }
}
