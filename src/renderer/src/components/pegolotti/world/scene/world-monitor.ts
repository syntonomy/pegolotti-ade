import * as THREE from 'three'
import type { WorldModels } from './world-assets'

export function placeWorldMonitor(
  room: THREE.Group,
  context: WorldModels['context'],
  position: { x: number; z: number }
) {
  const desk = new THREE.Group()
  desk.position.set(position.x, 0, position.z)
  desk.rotation.y = Math.PI
  for (const name of ['Desk', 'Keyboard']) {
    const prop = context.scene.getObjectByName(name)?.clone(true)
    if (prop) {
      prop.visible = true
      desk.add(prop)
    }
  }
  const screenNode = desk.getObjectByName('Ecran')
  if (!(screenNode instanceof THREE.Mesh)) {
    throw new Error('Écran du bureau 3D indisponible')
  }
  const screen: THREE.Mesh = screenNode
  room.add(desk)
  screen.geometry.computeBoundingBox()
  const bounds = screen.geometry.boundingBox!
  const size = bounds.getSize(new THREE.Vector3())
  const center = bounds.getCenter(new THREE.Vector3())
  const original = screen.material
  const background = new THREE.MeshBasicMaterial({ color: 0x07131b, toneMapped: false })
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false })
  const image = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material)
  image.position.set(center.x, center.y, bounds.min.z - 0.002)
  image.rotation.y = Math.PI
  image.visible = false
  screen.add(image)

  let texture: THREE.CanvasTexture | null = null
  let canvas: HTMLCanvasElement | null = null

  function setFrame(next: HTMLCanvasElement | null) {
    if (next !== canvas) {
      texture?.dispose()
      texture = next ? new THREE.CanvasTexture(next) : null
      canvas = next
      if (texture) {
        texture.colorSpace = THREE.SRGBColorSpace
        texture.generateMipmaps = false
        texture.minFilter = THREE.LinearFilter
      }
      material.map = texture
      material.needsUpdate = true
    }
    image.visible = !!canvas && canvas.width > 0 && canvas.height > 0
    if (image.visible && canvas && texture) {
      const scale = Math.min(size.x / canvas.width, size.y / canvas.height)
      image.scale.set(canvas.width * scale, canvas.height * scale, 1)
      texture.needsUpdate = true
    }
    screen.material = image.visible ? background : original
  }

  return {
    desk,
    image,
    setFrame,
    moveTo(position: THREE.Vector3) {
      const x = position.x + 1.3
      const z = position.z + 0.62
      const moved = desk.position.x !== x || desk.position.z !== z
      desk.position.set(x, 0, z)
      return moved
    },
    dispose() {
      setFrame(null)
      desk.removeFromParent()
      image.geometry.dispose()
      material.dispose()
      background.dispose()
    }
  }
}
