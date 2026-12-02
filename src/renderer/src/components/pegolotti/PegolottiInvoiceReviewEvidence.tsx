import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type {
  PegolottiInvoiceCorrection,
  PegolottiInvoiceCorrectionReceipt
} from '../../../../shared/pegolotti-invoice-correction'
import type {
  PegolottiInvoiceReview,
  PegolottiInvoiceReviewDiagnostic
} from '../../../../shared/pegolotti-invoice-review'
import { formatPegolottiAmount } from './pegolotti-format'

const statusLabel = {
  unchanged: 'La relecture retrouve la même analyse.',
  proposal: 'Nouvelle lecture à vérifier sur le PDF.',
  unavailable: 'La relecture n’a pas permis de vérifier les lignes de cette facture.',
  stale: 'La facture ou son analyse a changé. Relancez la relecture.',
  ineligible: 'L’analyse enregistrée ne demande plus de relecture.'
}

const diagnosticLabel = {
  'no-text':
    'Le PDF ne contient pas de texte sélectionnable. Consulte l’original ou importe une copie avec du texte.',
  'unrecognized-format':
    'Le PDF contient du texte, mais le format de facture de ce fournisseur n’a pas été reconnu. Vérifie l’original.',
  'password-required': 'Le PDF est protégé par un mot de passe. Importe une copie accessible.',
  'invalid-pdf':
    'Ce fichier PDF est illisible. Télécharge une nouvelle copie auprès du fournisseur.',
  'reader-failure': 'La lecture locale a échoué. Réessaie la relecture.'
} satisfies Record<PegolottiInvoiceReviewDiagnostic, string>

type InvoiceLine = Extract<PegolottiInvoiceReview, { lines: unknown }>['lines'][number]

function invoiceLineDetails(line: InvoiceLine): string {
  const price = line.unitPriceDecimal
    ? `${line.unitPriceDecimal.replace('.', ',')} €`
    : line.unitPriceCents === null
      ? null
      : formatPegolottiAmount(line.unitPriceCents)
  return [
    line.reference && `Réf. ${line.reference}`,
    line.gtin && `EAN ${line.gtin}`,
    line.quantity !== null && `Qté ${line.quantity.toLocaleString('fr-FR')}`,
    line.billingUnit,
    line.printedPackQuantity,
    price && `Prix unitaire ${price}`,
    line.totalCents !== null && `Ligne ${formatPegolottiAmount(line.totalCents)}`,
    line.taxBasis
  ]
    .filter(Boolean)
    .join(' · ')
}

export function PegolottiInvoiceReviewEvidence({
  review,
  onOpenPage,
  onConfirm
}: {
  review: PegolottiInvoiceReview
  onOpenPage?: (page: number) => void
  onConfirm?: (command: PegolottiInvoiceCorrection) => Promise<PegolottiInvoiceCorrectionReceipt>
}): React.JSX.Element {
  const [choices, setChoices] = useState<ReadonlyMap<number, string>>(new Map())
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [receipt, setReceipt] = useState<PegolottiInvoiceCorrectionReceipt>()
  const intent = useRef<{ selection: string; id: string } | null>(null)
  const diagnostic = 'diagnostic' in review && review.diagnostic
  const diagnosticMessage = diagnostic ? diagnosticLabel[diagnostic] : undefined
  const reviewConfirmation =
    review.status === 'proposal' && onConfirm ? review.confirmation : undefined
  const recordedLines = reviewConfirmation?.recordedLines ?? []
  const selection = [...choices]
    .filter(([, action]) => action !== 'pending')
    .sort(([first], [second]) => first - second)
    .map(([candidateLine, action]) => ({
      candidateLine,
      replacesLine: action === 'add' ? null : Number(action)
    }))

  async function confirm(): Promise<void> {
    if (
      pending ||
      receipt ||
      !reviewConfirmation ||
      !onConfirm ||
      !selection.length ||
      review.status !== 'proposal'
    ) {
      return
    }
    const selectionKey = JSON.stringify(selection)
    if (intent.current?.selection !== selectionKey) {
      intent.current = { selection: selectionKey, id: createNonSecureContextUuid() }
    }
    setPending(true)
    setFailed(false)
    try {
      const result = await onConfirm({
        commandId: intent.current.id,
        supplierId: review.supplierId,
        invoiceId: review.invoiceId,
        sourceHash: review.sourceHash,
        baselineHash: review.baselineHash,
        candidateHash: reviewConfirmation.candidateHash,
        confirmed: true,
        lines: selection
      })
      setReceipt(result)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return (
    <section aria-label="Résultat de la relecture" className="space-y-2 text-sm">
      <p role="status" className="font-medium">
        {review.status === 'unavailable' && diagnosticMessage
          ? diagnosticMessage
          : statusLabel[review.status]}
      </p>
      {review.status !== 'unavailable' && diagnosticMessage && (
        <p className="text-xs text-muted-foreground">{diagnosticMessage}</p>
      )}
      {'lines' in review && (
        <>
          <p className="text-xs text-muted-foreground">
            Analyse enregistrée v{review.recordedParserVersion} · Relecture v{review.parserVersion}
          </p>
          {review.lines.length > 0 && (
            <ul aria-label="Lignes et pages du PDF" className="divide-y divide-border">
              {review.lines.map((line, index) => {
                const details = invoiceLineDetails(line)
                const candidateLine = line.candidateLine
                const action = candidateLine ? choices.get(candidateLine) : undefined
                const previous = recordedLines.find(
                  ({ recordedLine }) => String(recordedLine) === action
                )
                return (
                  <li
                    key={index}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2"
                  >
                    <div className="min-w-0">
                      <p className="wrap-anywhere">{line.name}</p>
                      {details && (
                        <p className="text-xs text-muted-foreground wrap-anywhere">{details}</p>
                      )}
                    </div>
                    {onOpenPage ? (
                      <Button
                        size="xs"
                        variant="outline"
                        aria-label={`Voir ${line.name} à la page ${line.page}`}
                        onClick={() => onOpenPage(line.page)}
                      >
                        Page {line.page}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Page {line.page}</span>
                    )}
                    {reviewConfirmation && candidateLine && !receipt && (
                      <div className="w-full space-y-1">
                        <Select
                          value={action ?? 'pending'}
                          disabled={pending}
                          onValueChange={(value) =>
                            setChoices((prior) => new Map(prior).set(candidateLine, value))
                          }
                        >
                          <SelectTrigger
                            aria-label={`Décision pour ${line.name}, ligne ${candidateLine}`}
                            size="sm"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="pending">Laisser en attente</SelectItem>
                            <SelectItem value="add">Ajouter la ligne</SelectItem>
                            {recordedLines.map(({ recordedLine, name }) => (
                              <SelectItem key={recordedLine} value={String(recordedLine)}>
                                Remplacer la ligne {recordedLine} · {name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {previous && (
                          <p className="text-xs text-muted-foreground wrap-anywhere">
                            {previous.name} · Page {previous.page} · {invoiceLineDetails(previous)}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {reviewConfirmation && !receipt && (
            <Button
              size="sm"
              disabled={pending || !selection.length}
              onClick={() => void confirm()}
            >
              {pending ? 'Enregistrement…' : 'Confirmer les lignes vérifiées'}
            </Button>
          )}
          {failed && (
            <p role="alert" className="text-destructive">
              L’enregistrement a échoué. Réessaie ou rouvre la relecture si la facture a changé.
            </p>
          )}
          {receipt && (
            <p role="status" className="font-medium">
              {receipt.lines.length === 1
                ? '1 ligne vérifiée enregistrée.'
                : `${receipt.lines.length} lignes vérifiées enregistrées.`}
            </p>
          )}
          {review.parsedLines > review.lines.length && (
            <p className="text-xs text-muted-foreground">
              {review.lines.length} lignes avec page affichées sur {review.parsedLines} lignes lues.
            </p>
          )}
        </>
      )}
    </section>
  )
}
