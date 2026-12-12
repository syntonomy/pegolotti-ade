import { useEffect, useState } from 'react'
import type { PegolottiCatalogueGraph } from '../../../../../shared/pegolotti-catalogue-graph'

type Api = Pick<NonNullable<Window['api']['pegolotti']>, 'catalogueGraph'>

export type CatalogueGraphState =
  | { status: 'loading' | 'failed' | 'unavailable' }
  | { status: 'ready'; graph: PegolottiCatalogueGraph }

export function useCatalogueGraph(api: Api, profileId: string): CatalogueGraphState {
  const [read, setRead] = useState<{ profileId: string; state: CatalogueGraphState }>()
  useEffect(() => {
    if (!api.catalogueGraph) {
      return
    }
    let active = true
    void api.catalogueGraph(profileId).then(
      (graph) => {
        if (active) {
          setRead({
            profileId,
            state: graph ? { status: 'ready', graph } : { status: 'unavailable' }
          })
        }
      },
      () => {
        if (active) {
          setRead({ profileId, state: { status: 'failed' } })
        }
      }
    )
    return () => {
      active = false
    }
  }, [api, profileId])
  if (!api.catalogueGraph) {
    return { status: 'unavailable' }
  }
  return read?.profileId === profileId ? read.state : { status: 'loading' }
}
