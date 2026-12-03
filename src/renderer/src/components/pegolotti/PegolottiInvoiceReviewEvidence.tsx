import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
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
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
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
    const commandId = intent.current.id
    setPending(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          const result = await onConfirm({
            commandId,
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
        }
      },
      () => {
        setPending(false)
      }
    )
  }

  return (
    <section
      aria-label={t('pegolotti.invoices.26ef6853373c', 'Review result')}
      className="space-y-2 text-sm"
    >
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
            {t('pegolotti.invoices.1236d0baa211', 'Saved analysis v')}
            {review.recordedParserVersion} {t('pegolotti.invoices.0e5ddc712662', '· Review v')}
            {review.parserVersion}
          </p>
          {review.lines.length > 0 && (
            <ul
              aria-label={t('pegolotti.invoices.24964c396fa2', 'PDF lines and pages')}
              className="divide-y divide-border"
            >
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
                        aria-label={t(
                          'pegolotti.invoices.11ad0e3950b8',
                          'View {{value0}} on page {{value1}}',
                          { value0: line.name, value1: line.page }
                        )}
                        onClick={() => onOpenPage(line.page)}
                      >
                        {t('pegolotti.invoices.cd8c96b0cc91', 'Page')} {line.page}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {t('pegolotti.invoices.cd8c96b0cc91', 'Page')} {line.page}
                      </span>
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
                            aria-label={t(
                              'pegolotti.invoices.5230b785ad64',
                              'Decision for {{value0}}, line {{value1}}',
                              { value0: line.name, value1: candidateLine }
                            )}
                            size="sm"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="pending">
                              {t('pegolotti.invoices.092d21c373bc', 'Leave pending')}
                            </SelectItem>
                            <SelectItem value="add">
                              {t('pegolotti.invoices.5f80247c44b6', 'Add line')}
                            </SelectItem>
                            {recordedLines.map(({ recordedLine, name }) => (
                              <SelectItem key={recordedLine} value={String(recordedLine)}>
                                {t('pegolotti.invoices.d809caa410a3', 'Replace line')}{' '}
                                {recordedLine} · {name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {previous && (
                          <p className="text-xs text-muted-foreground wrap-anywhere">
                            {previous.name} {t('pegolotti.invoices.037960232ae0', '· Page')}{' '}
                            {previous.page} · {invoiceLineDetails(previous)}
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
              {pending
                ? t('pegolotti.invoices.d812789d50e4', 'Saving…')
                : t('pegolotti.invoices.f926dd579ce1', 'Confirm verified lines')}
            </Button>
          )}
          {failed && (
            <p role="alert" className="text-destructive">
              {t(
                'pegolotti.invoices.49ba0810df68',
                'Saving failed. Try again or reopen the review if the invoice changed.'
              )}
            </p>
          )}
          {receipt && (
            <p role="status" className="font-medium">
              {receipt.lines.length === 1
                ? t('pegolotti.invoices.212e186928ed', '1 verified line saved.')
                : t('pegolotti.invoices.a3c25b71526a', '{{value0}} verified lines saved.', {
                    value0: receipt.lines.length
                  })}
            </p>
          )}
          {review.parsedLines > review.lines.length && (
            <p className="text-xs text-muted-foreground">
              {review.lines.length}{' '}
              {t('pegolotti.invoices.d0532f90c4d8', 'lines with pages shown out of')}{' '}
              {review.parsedLines} {t('pegolotti.invoices.31b3b0447b14', 'lines read.')}
            </p>
          )}
        </>
      )}
    </section>
  )
}
