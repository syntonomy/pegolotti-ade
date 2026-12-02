import { ArrowLeft, ShoppingBasket } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { PegolottiBasketResult } from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketReceiptRead } from '../../../../shared/pegolotti-basket-receipt'
import { formatPegolottiDate } from './pegolotti-format'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiPageHeader } from './PegolottiPageHeader'

export function PegolottiBasketPreparationHeader({
  onBack,
  working,
  prepareAgent,
  onOpenChat
}: {
  onBack?: () => void
  working: boolean
  prepareAgent?: ComponentProps<typeof PegolottiAgentButton>['prepare']
  onOpenChat?: () => void
}) {
  return (
    <PegolottiPageHeader title="Préparation de commande" icon={ShoppingBasket}>
      {onBack && (
        <Button type="button" size="sm" variant="ghost" disabled={working} onClick={onBack}>
          <ArrowLeft aria-hidden="true" /> Mon magasin
        </Button>
      )}
      {prepareAgent && onOpenChat && (
        <PegolottiAgentButton
          name="Agent Achats"
          role="purchasing"
          prepare={prepareAgent}
          onOpened={onOpenChat}
        />
      )}
    </PegolottiPageHeader>
  )
}

export function PegolottiBasketLoadNotice({
  failed,
  onRetry
}: {
  failed: boolean
  onRetry: () => void
}) {
  return (
    <div className="flex items-center gap-3 px-5 py-4 text-sm text-muted-foreground">
      <p role={failed ? 'alert' : 'status'}>
        {failed ? 'Le brouillon est indisponible.' : 'Chargement du brouillon…'}
      </p>
      {failed && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Réessayer
        </Button>
      )}
    </div>
  )
}

export function PegolottiBasketDispatchPanel({
  receipt,
  result,
  calculating,
  error,
  saved,
  assistant,
  children
}: {
  receipt?: PegolottiBasketReceiptRead
  result: PegolottiBasketResult | null
  calculating: boolean
  error?: string
  saved: boolean
  assistant?: ReactNode
  children?: ReactNode
}) {
  const receiptNotice =
    receipt && (receipt.status !== 'matched' || result === receipt.receipt.result)
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <h2
        id="pegolotti-basket-dispatch"
        className="border-b border-border px-4 py-3 text-base font-semibold"
      >
        Répartition par fournisseur
      </h2>
      {receipt && receiptNotice && (
        <p role="status" className="border-b border-border px-4 py-3 text-sm text-muted-foreground">
          {receipt.status === 'matched'
            ? `Calcul de l’Agent Achats du ${formatPegolottiDate(receipt.receipt.calculatedAt)}. Recalcule pour confirmer les conditions du jour.`
            : receipt.status === 'draft-changed'
              ? 'La préparation a changé depuis ce calcul. Voici le brouillon actuel.'
              : 'Ce résultat est indisponible. Voici le brouillon actuel.'}
        </p>
      )}
      {result && children}
      {!result && !error && (
        <p role="status" className="flex items-start gap-2.5 p-4 text-sm text-muted-foreground">
          {calculating && <LoadingSpinner className="size-4" />}
          {calculating
            ? 'Lecture des offres et calcul des paniers…'
            : 'Calcule la répartition pour voir les fournisseurs proposés.'}
        </p>
      )}
      {error && (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="px-4 pb-3 text-sm text-muted-foreground">
          Préparation enregistrée.
        </p>
      )}
      {assistant && <div className="border-t border-border px-4 py-3">{assistant}</div>}
    </div>
  )
}
