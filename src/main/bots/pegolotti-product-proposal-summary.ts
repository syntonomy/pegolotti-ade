import type { RestaurantProductProposalCandidate } from '../pegolotti/restaurant-product-proposals'

type OwnerQuestion = { supplierId: string; supplierProductId: string; reason: string }

const lineLimit = 180

function clip(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > lineLimit ? `${line.slice(0, lineLimit - 1).trimEnd()}…` : line
}

/**
 * The owner's request in three lines: what was bought, what is proposed, what to decide.
 * The agent's full evidence stays on the article in Mon magasin.
 */
export function pegolottiProductProposalSummary(
  productName: string,
  candidates: readonly Pick<
    RestaurantProductProposalCandidate,
    'supplierId' | 'supplierProductId' | 'evidence'
  >[],
  ownerQuestions: readonly OwnerQuestion[],
  applied: boolean
): string {
  const question = ownerQuestions[0]
  const focus =
    (question &&
      candidates.find(
        ({ supplierId, supplierProductId }) =>
          supplierId === question.supplierId && supplierProductId === question.supplierProductId
      )) ??
    candidates[0]
  const offer = focus?.evidence.split('\n')[0] ?? ''
  const others = candidates.length - 1
  const pointToVerify =
    question?.reason ??
    focus?.evidence
      .split('\n')
      .find((line) => line.startsWith('À vérifier '))
      ?.slice('À vérifier '.length)
  return [
    `Article acheté : ${clip(productName)}`,
    `Proposition : ${clip(offer)}${others > 0 ? ` (et ${others} autre${others > 1 ? 's' : ''})` : ''}`,
    !applied
      ? `À décider : ${clip(pointToVerify ?? 'confirmer ce rapprochement')} Examinez l’article dans Mon magasin.`
      : 'Rapprochements appliqués dans Mon magasin.'
  ].join('\n')
}

export function proposalEvidence(
  review: { candidates: readonly Pick<RestaurantProductProposalCandidate, 'evidence'>[] } | null
): string | null {
  return review?.candidates.map(({ evidence }) => evidence).join('\n\n') ?? null
}
