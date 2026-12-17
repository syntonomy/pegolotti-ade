import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { PegolottiBasketResult } from '../../../../shared/pegolotti-basket'

/** The result without a line the owner has just settled, shown before the allocation is redone. */
function withoutSettledBasketIssue(
  result: PegolottiBasketResult | null,
  productId: string,
  supplierProductId: string
): PegolottiBasketResult | null {
  return result?.engine?.issues
    ? {
        ...result,
        engine: {
          ...result.engine,
          issues: result.engine.issues.filter(
            (issue) =>
              issue.productId !== productId || issue.supplierProductId !== supplierProductId
          )
        }
      }
    : result
}

type QuietCalculation = {
  calculate: () => Promise<PegolottiBasketResult>
  onResult: Dispatch<SetStateAction<PegolottiBasketResult | null>>
  onFailure: () => void
}
type QuietState = { running: boolean; again: boolean }

async function runQuietCalculation(
  state: { current: QuietState },
  latest: { current: QuietCalculation }
): Promise<void> {
  state.current.running = true
  try {
    let result = await latest.current.calculate()
    while (state.current.again) {
      state.current.again = false
      result = await latest.current.calculate()
    }
    latest.current.onResult(result)
  } catch {
    latest.current.onFailure()
  }
  state.current = { running: false, again: false }
}

/** Works the allocation out again behind the screen; settling more lines meanwhile runs it once more. */
export function useBasketQuietCalculation(
  calculate: QuietCalculation['calculate'],
  onResult: QuietCalculation['onResult'],
  onFailure: QuietCalculation['onFailure']
) {
  const state = useRef<QuietState>({ running: false, again: false })
  const latest = useRef<QuietCalculation>({ calculate, onResult, onFailure })
  useEffect(() => {
    latest.current = { calculate, onResult, onFailure }
  })
  const [quiet] = useState(() => ({
    isRunning: () => state.current.running,
    settle(productId: string, supplierProductId: string): void {
      latest.current.onResult((shown) =>
        withoutSettledBasketIssue(shown, productId, supplierProductId)
      )
      if (state.current.running) {
        state.current.again = true
        return
      }
      void runQuietCalculation(state, latest)
    }
  }))
  return quiet
}

/** What blocks a saved preparation shows as soon as it opens, without being asked for. */
export function useBasketDiagnosisOnOpen(
  key: string,
  idle: boolean,
  calculate: () => Promise<void>
): void {
  const diagnosed = useRef('')
  useEffect(() => {
    if (idle && diagnosed.current !== key) {
      diagnosed.current = key
      void calculate()
    }
  })
}

/** The revision on screen, for a reading that must tell the same draft from another one. */
export function useShownBasketRevision(revision: string) {
  const shown = useRef('')
  useEffect(() => {
    shown.current = revision
  }, [revision])
  return shown
}
