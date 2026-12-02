import type { Scene, Vector3 } from 'three'
import type { PegolottiLiveSupplierId } from '../../../../../../shared/pegolotti'
import { createWorldActor, type PegolottiWorldActor } from './world-actors'
import type { WorldModels } from './world-assets'
import { homeActorPosition } from './world-layout'
import type { placeSupplierDistrict } from './world-supplier-district'

export function placeWorldCast(
  scene: Scene,
  models: WorldModels,
  district: Pick<ReturnType<typeof placeSupplierDistrict>, 'actorPosition'>
) {
  const actors = new Map<string, ReturnType<typeof createWorldActor>>()

  return {
    actors,
    update(
      next: readonly PegolottiWorldActor[],
      selectedId: string | null,
      participants?: ReadonlySet<string>
    ) {
      const ids = new Set(next.map(({ id }) => id))
      for (const [id, actor] of actors) {
        if (!ids.has(id)) {
          actor.dispose()
          actors.delete(id)
        }
      }

      const reserved = new Set(next.map(({ station }) => station?.slot))
      const assigned = new Set<number>()
      const occupants = new Map<PegolottiLiveSupplierId, number>()
      let unassignedSlot = 0
      let selectedTarget: Vector3 | null = null
      for (const model of next.toSorted((a, b) => a.id.localeCompare(b.id))) {
        let slot = model.station?.slot
        if (slot === undefined || assigned.has(slot)) {
          while (reserved.has(unassignedSlot) || assigned.has(unassignedSlot)) {
            unassignedSlot += 1
          }
          slot = unassignedSlot++
        }
        assigned.add(slot)
        const site = model.worksite?.supplierId ?? model.homeSupplierId
        const lane = site ? (occupants.get(site) ?? 0) : 0
        if (site) {
          occupants.set(site, lane + 1)
        }
        const target = (site && district.actorPosition(site, lane)) || homeActorPosition(slot)
        let actor = actors.get(model.id)
        if (!actor) {
          actor = createWorldActor(scene, models, model, target)
          actors.set(model.id, actor)
        }
        const selected = model.id === selectedId
        actor.update(model, target, selected)
        actor.root.visible = participants?.has(model.id) ?? true
        if (selected) {
          selectedTarget = target
        }
      }
      return selectedTarget
    },
    dispose() {
      for (const actor of actors.values()) {
        actor.dispose()
      }
      actors.clear()
    }
  }
}
