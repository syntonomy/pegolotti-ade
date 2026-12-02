import type {
  GptDispatchCompatibility,
  GptDispatchNeed
} from '../../../src/main/pegolotti/gpt-dispatch/snapshot'

export function projectStoreLinksV6(
  items: GptDispatchNeed[],
  catalog: {
    needProducts: { needId: string; productId: string }[]
    references: {
      id: string
      productId: string
      offerId: string
      kind: 'identical' | 'substitute'
      decision: GptDispatchCompatibility['decision']
      note: string
    }[]
  }
): { items: GptDispatchNeed[]; compatibilities: GptDispatchCompatibility[] }
