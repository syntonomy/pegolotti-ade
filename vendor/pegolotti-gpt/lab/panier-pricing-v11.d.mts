import type {
  GptCommercialQuoteResult,
  GptDispatchLine
} from '../../../src/main/pegolotti/gpt-dispatch/result'
import type {
  GptDispatchData,
  GptDispatchPreparedProgram
} from '../../../src/main/pegolotti/gpt-dispatch/snapshot'

export function validateConditionReadV11(
  payload: unknown,
  data: GptDispatchData,
  supplierId: string
): {
  supported: boolean
  sourceKey: string | null
  program: GptDispatchPreparedProgram | null
  violations: { code: string; message: string }[]
  semanticFidelityVerified: false
}

export function quoteCommercialBasketV11(
  lines: Pick<
    GptDispatchLine,
    'offerId' | 'supplierId' | 'needId' | 'quantity' | 'deliveryDay' | 'packs'
  >[],
  data: GptDispatchData
): GptCommercialQuoteResult
