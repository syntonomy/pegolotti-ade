import * as THREE from 'three'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'

const modelPaths = {
  mascot: 'mascotte-3d/pegolotti-v2-10.glb',
  context: 'mascotte-3d/work-context-v2-10.glb',
  market: 'supplier-stores/market.glb',
  warehouse: 'supplier-stores/warehouse.glb',
  cart: 'supplier-stores/supplier-cart.glb',
  parcel: 'supplier-stores/parcel.glb'
} as const

export type WorldModels = Record<keyof typeof modelPaths, GLTF>

export async function loadWorldModels(base: URL, signal?: AbortSignal): Promise<WorldModels> {
  const decoderPath = new URL('decoders/draco/', base)
  const decoderUrl = new URL('draco_decoder.js', decoderPath).href
  const manager = new THREE.LoadingManager().setURLModifier((url) =>
    url === decoderUrl ? new URL('draco_decoder.txt', decoderPath).href : url
  )
  const draco = new DRACOLoader(manager)
    .setDecoderPath(decoderPath.href)
    .setDecoderConfig({ type: 'js' })
    .setWorkerLimit(1)
  const loader = new GLTFLoader(manager).setDRACOLoader(draco)
  const settled = await Promise.allSettled(
    Object.entries(modelPaths).map(async ([key, path]) => {
      const data = await fetch(new URL(`assets/${path}`, base), { signal })
      if (!data.ok) {
        throw new Error(`Ressource 3D indisponible : ${path}`)
      }
      const bytes = await data.arrayBuffer()
      signal?.throwIfAborted()
      return [key, await loader.parseAsync(bytes, new URL('assets/', base).href)] as const
    })
  )
  draco.dispose()
  const models = Object.fromEntries(
    settled.flatMap((item) => (item.status === 'fulfilled' ? [item.value] : []))
  ) as WorldModels
  const failure = settled.find((item) => item.status === 'rejected')
  if (failure || signal?.aborted) {
    disposeWorldModels(models)
    signal?.throwIfAborted()
    throw failure?.reason
  }
  return models
}

export function disposeWorldModels(models: Partial<WorldModels>): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  for (const model of Object.values(models)) {
    model.scene.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        geometries.add(node.geometry)
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          materials.add(material)
        }
      }
    })
  }
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof THREE.Texture) {
        textures.add(value)
      }
    }
    material.dispose()
  }
  for (const texture of textures) {
    texture.dispose()
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) {
      texture.image.close()
    }
  }
  for (const geometry of geometries) {
    geometry.dispose()
  }
}

export function cloneSupplierRoom(asset: GLTF): THREE.Group {
  const room = asset.scene.clone(true)
  room.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) {
      return
    }
    const materials: THREE.Material[] = Array.isArray(node.material)
      ? node.material
      : [node.material]
    const oldShelfGlyph =
      /^STORE_[^_]+_/.test(node.name) &&
      materials.some((material) => /^Accent(?:[._]?\d+)?$/.test(material.name))
    if (
      oldShelfGlyph ||
      /^(PRICE_|PANEL_|SHOP_SIGN$)/.test(node.name) ||
      /^STORE_[^_]+_(Tomato|Ceramic|Wine|Label|Terracotta|Paper|Brass|Accent)(?:[._]?\d+)?$/.test(
        node.name
      )
    ) {
      node.visible = false
    }
  })
  return room
}
