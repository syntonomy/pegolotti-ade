import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type {
  PegolottiPurchasingAccessCard,
  PegolottiPurchasingAccessResult
} from '../../../../../shared/pegolotti-purchasing-access'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiBasketCard } from './NativeChatPegolottiBasketCard'

type PurchasingActions = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'approvePurchasingAccess' | 'basketReceipt' | 'previewBasketCarts' | 'applyBasketCarts'
>

export function NativeChatPegolottiPurchasingAccessCard({
  proposal,
  api
}: {
  proposal: PegolottiPurchasingAccessCard
  api: PurchasingActions
}): React.JSX.Element {
  const { profileId, proposalId } = proposal
  const owner = useNativeChatVisualOwner()
  const mounted = useMountedRef()
  const profileActive = useAppStore(
    ({ activeOrcaProfileId, orcaProfileSwitching }) =>
      activeOrcaProfileId === profileId && !orcaProfileSwitching
  )
  const [busy, setBusy] = useState(false)
  const [resolved, setResolved] = useState<PegolottiPurchasingAccessResult>()
  const [issue, setIssue] = useState<string>()

  const mayApprove =
    profileActive &&
    owner?.target.kind === 'local' &&
    typeof api.approvePurchasingAccess === 'function'

  async function approve(): Promise<void> {
    const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
    if (
      !mayApprove ||
      busy ||
      resolved ||
      activeOrcaProfileId !== profileId ||
      orcaProfileSwitching
    ) {
      return
    }
    setIssue(undefined)
    setBusy(true)
    try {
      const result = await api.approvePurchasingAccess({ profileId, proposalId })
      if (mounted.current) {
        setResolved(result)
      }
    } catch {
      if (mounted.current) {
        setIssue('La proposition est indisponible. Relance le calcul dans le chat.')
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
      }
    }
  }

  if (resolved?.status === 'calculated') {
    return <NativeChatPegolottiBasketCard result={resolved.receipt} api={api} />
  }

  return (
    <SecuritySurface>
      <Card className="gap-0 border-border py-0 shadow-none">
        <CardHeader className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <KeyRound aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2 className="text-sm font-semibold">Accès fournisseur de l’Agent Achats</h2>
        </CardHeader>
        <CardContent className="space-y-2 px-4 py-3">
          <div className="text-sm text-muted-foreground">
            {resolved?.status === 'granted' ? (
              <p role="status">Accès accordés. {resolved.issue}</p>
            ) : (
              <>
                <p>L’Agent Achats a besoin d’un accès durable en lecture pour ce calcul.</p>
                <ul className="mt-1 list-inside list-disc">
                  {proposal.suppliers.map(({ supplierId, supplierName }) => (
                    <li key={supplierId}>{supplierName}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
          {mayApprove && !resolved && (
            <Button type="button" size="sm" disabled={busy} onClick={() => void approve()}>
              {busy && <LoadingSpinner />}
              {busy ? 'Reprise du calcul…' : 'Autoriser la lecture et reprendre le calcul'}
            </Button>
          )}
          {issue && (
            <p role="alert" className="text-sm text-destructive">
              {issue}
            </p>
          )}
        </CardContent>
      </Card>
    </SecuritySurface>
  )
}
