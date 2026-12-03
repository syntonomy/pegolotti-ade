import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Link2 } from 'lucide-react'
import { useState } from 'react'
import { PegolottiInvoicePreview } from '@/components/pegolotti/PegolottiInvoicePreview'
import type {
  InvoiceRelationsApi,
  PegolottiInvoiceRelationPlan
} from '@/components/pegolotti/PegolottiInvoiceRelations'
import { usePegolottiInvoiceOpening } from '@/components/pegolotti/use-pegolotti-invoice-opening'
import type { InvoiceVersionsApi } from '@/components/pegolotti/use-pegolotti-invoice-versions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiInvoiceRelationProposal } from '../../../../../shared/pegolotti-invoice-relations'
import { useTranslate } from '@/i18n/use-translate'

type InvoiceRelationCardApi = InvoiceRelationsApi &
  InvoiceVersionsApi &
  Pick<NonNullable<Window['api']['pegolotti']>, 'readInvoicePdf'>

export function NativeChatPegolottiInvoiceRelationCard({
  proposal,
  api
}: {
  proposal: PegolottiInvoiceRelationProposal
  api: InvoiceRelationCardApi
}): React.JSX.Element {
  const t = useTranslate()
  const activeProfile = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const [plan, setPlan] = useState<PegolottiInvoiceRelationPlan>()
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { profileId, supplierId, invoiceId, targetId } = proposal
  const current = (): boolean => {
    const state = useAppStore.getState()
    return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }
  const { openInvoice, closeInvoicePreview, restoreInvoiceFocus, invoicePreview, invoiceError } =
    usePegolottiInvoiceOpening({
      async readInvoicePdf(id) {
        if (!current() || id !== invoiceId) {
          throw new Error('La facture est indisponible dans ce profil.')
        }
        return api.readInvoicePdf(id, {
          profileId,
          supplierId,
          invoiceId,
          sourceHash: proposal.sourceHash
        })
      }
    })

  async function openProposal(): Promise<void> {
    if (preparing || !current()) {
      return
    }
    setPreparing(true)
    setError(null)
    const request = {
      profileId,
      supplierId,
      invoiceId,
      targetId,
      kind: proposal.relationKind,
      action: proposal.action
    }
    return await finishPegolottiAction(
      async () => {
        try {
          const proof = await api.previewInvoiceRelation(request)
          if (!current()) {
            return
          }
          if (
            proof.source.id !== invoiceId ||
            proof.target.id !== targetId ||
            proof.source.hash !== proposal.sourceHash ||
            proof.target.hash !== proposal.targetHash ||
            proof.source.revision !== proposal.sourceRevision ||
            proof.target.revision !== proposal.targetRevision ||
            proof.expectedEvent !== proposal.expectedEvent ||
            proof.expectedRevision !== proposal.expectedRevision
          ) {
            setError('Une pièce a changé depuis la proposition. Demande une nouvelle vérification.')
            return
          }
          setPlan({
            request,
            proof,
            target: { id: targetId, title: proof.targetTitle, issuedOn: null }
          })
          await openInvoice(invoiceId, 'invoice', undefined, supplierId)
        } catch {
          setError('La vérification des pièces est indisponible. Ouvre la facture depuis Factures.')
        }
      },
      () => {
        setPreparing(false)
      }
    )
  }

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b px-4 py-3">
        <Link2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-sm font-semibold wrap-anywhere">
          {proposal.action === 'withdraw'
            ? t('pegolotti.invoices.da6368d5b8f9', 'Association removal')
            : proposal.relationKind === 'credit'
              ? t('pegolotti.invoices.04cd47023833', 'Link a credit note')
              : t('pegolotti.invoices.5c6c4ac8ad4f', 'Link a correction document')}
        </h2>
      </CardHeader>
      <CardContent className="space-y-2.5 px-4 py-3">
        <p className="text-sm wrap-anywhere">
          {proposal.sourceTitle} · {proposal.targetTitle}
        </p>
        <Button
          size="xs"
          variant="outline"
          disabled={preparing || switching || profileId !== activeProfile}
          onClick={() => void openProposal()}
        >
          {t('pegolotti.invoices.3483af36ed31', 'Verify both documents')}
        </Button>
        {(error || invoiceError) && (
          <p role="alert" className="text-xs text-destructive">
            {error || invoiceError}
          </p>
        )}
      </CardContent>
      <PegolottiInvoicePreview
        invoice={invoicePreview}
        title={plan?.proof.sourceTitle ?? proposal.sourceTitle}
        relationPlan={plan}
        api={api}
        onClose={closeInvoicePreview}
        onRestoreFocus={restoreInvoiceFocus}
      />
    </Card>
  )
}
