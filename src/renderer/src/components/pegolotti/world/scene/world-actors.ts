import * as THREE from 'three'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import type { PegolottiLiveSupplierId } from '../../../../../../shared/pegolotti'
import type { PegolottiBasketCartActivity } from '../../../../../../shared/pegolotti-basket-carts'
import type { WorldModels } from './world-assets'
import { worldWalkRoute } from './world-layout'

export type PegolottiWorldActor = {
  id: string
  name: string
  color: string
  state: 'idle' | 'busy' | 'waiting' | 'error'
  station?: { slot: number }
  activity?: 'browser' | 'document' | 'catalog' | 'calculation' | 'cart'
  worksite?: { supplierId: PegolottiLiveSupplierId; supplierName: string }
  homeSupplierId?: PegolottiLiveSupplierId
  basketCartActivity?: Pick<PegolottiBasketCartActivity, 'currentStep'>
}

const busyClips = {
  browser: 'SaisirClavier',
  document: 'ExaminerProduit',
  catalog: 'Recherche',
  calculation: 'Calcul',
  cart: 'Comparaison'
} as const

function activityClip(actor: PegolottiWorldActor, walking: boolean): string {
  const filling =
    actor.state === 'busy' &&
    actor.worksite &&
    actor.basketCartActivity?.currentStep?.operation === 'update-cart'
  if (walking) {
    return filling ? 'PousserCaddie' : 'Marche'
  }
  switch (actor.state) {
    case 'busy':
      if (filling) {
        return 'RayonVersCaddie'
      }
      return actor.activity ? busyClips[actor.activity] : 'Reflexion'
    case 'waiting':
      return 'Attention'
    case 'error':
      return 'Inquietude'
    case 'idle':
      return 'Repos'
  }
}

function drawName(
  context: CanvasRenderingContext2D,
  actor: PegolottiWorldActor,
  selected: boolean
) {
  const { canvas } = context
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.font = '600 28px sans-serif'
  let title = actor.name
  while (context.measureText(title).width > canvas.width - 64 && title.length > 2) {
    title = title.replace(/.…?$/u, '…')
  }
  const width = Math.ceil(context.measureText(title).width) + 62
  const left = (canvas.width - width) / 2
  context.beginPath()
  context.roundRect(left, 13, width, 50, 15)
  context.fillStyle = '#0c2130'
  context.fill()
  if (selected) {
    context.lineWidth = 3
    context.strokeStyle = actor.color
    context.stroke()
  }
  context.beginPath()
  context.arc(left + 19, 38, 6, 0, Math.PI * 2)
  context.fillStyle = actor.color
  context.fill()
  context.fillStyle = '#fff'
  context.textBaseline = 'middle'
  context.fillText(title, left + 36, 39)
}

export function createWorldActor(
  scene: THREE.Scene,
  { mascot, cart: cartAsset }: Pick<WorldModels, 'mascot' | 'cart'>,
  initial: PegolottiWorldActor,
  position: THREE.Vector3
) {
  const root = new THREE.Group()
  root.name = initial.name
  const model = cloneSkeleton(mascot.scene)
  model.scale.setScalar(0.49)
  model.traverse((node) => {
    if (node instanceof THREE.SkinnedMesh) {
      node.frustumCulled = false
    }
  })
  const mixer = new THREE.AnimationMixer(model)
  const clips = new Map(mascot.animations.map((clip) => [clip.name, mixer.clipAction(clip)]))
  const canvas = document.createElement('canvas')
  canvas.width = 390
  canvas.height = 76
  const context = canvas.getContext('2d')
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const material = new THREE.SpriteMaterial({ map: texture, depthWrite: false, toneMapped: false })
  const badge = new THREE.Sprite(material)
  badge.position.y = 1.97
  badge.scale.set(2.25, 0.44, 1)
  const cart = cartAsset.scene.clone(true)
  cart.scale.setScalar(0.4)
  cart.position.set(0.7, 0, 0.45)
  cart.visible = false
  root.add(model, badge, cart)
  scene.add(root)

  let data = initial
  let selected = false
  let target = position
  let route: THREE.Vector3[] = []
  let currentClip: THREE.AnimationAction | undefined
  root.position.copy(target)
  if (context) {
    drawName(context, data, selected)
  }

  return {
    root,
    update(next: PegolottiWorldActor, nextTarget: THREE.Vector3, focused: boolean) {
      if (
        context &&
        (data.name !== next.name || data.color !== next.color || selected !== focused)
      ) {
        drawName(context, next, focused)
        texture.needsUpdate = true
      }
      data = next
      selected = focused
      cart.visible = data.state === 'busy' && !!data.worksite && data.activity === 'cart'
      if (!target.equals(nextTarget)) {
        target = nextTarget
        route = worldWalkRoute(root.position, target)
      }
    },
    frame(delta: number, reducedMotion: boolean) {
      while (route.length && root.position.distanceTo(route[0]) <= 0.03) {
        route.shift()
      }
      const step = route[0]
      const walking = !!step && !reducedMotion
      if (step && walking) {
        const distance = root.position.distanceTo(step)
        root.rotation.y = Math.atan2(step.x - root.position.x, step.z - root.position.z)
        root.position.lerp(step, Math.min(1, (delta * 6.2) / distance))
      } else {
        route = []
        root.position.copy(target)
        root.rotation.y = 0
      }
      const nextClip = clips.get(activityClip(data, walking)) ?? clips.get('Repos')
      if (nextClip && nextClip !== currentClip) {
        mixer.stopAllAction()
        currentClip = nextClip.reset().setLoop(THREE.LoopRepeat, Infinity).play()
        if (reducedMotion) {
          currentClip.time = currentClip.getClip().duration * 0.35
        }
      }
      mixer.update(reducedMotion ? 0 : delta)
    },
    dispose() {
      mixer.stopAllAction()
      mixer.uncacheRoot(model)
      model.traverse((node) => {
        if (node instanceof THREE.SkinnedMesh) {
          node.skeleton.dispose()
        }
      })
      root.removeFromParent()
      texture.dispose()
      material.dispose()
    }
  }
}
