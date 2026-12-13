import { BOT_ITEM_LIMITS } from '../../shared/bots/bot-items'
import type { RestaurantProductProposalCandidate } from '../pegolotti/restaurant-product-proposals'

type OwnerQuestion = { supplierId: string; supplierProductId: string; reason: string }

const lineLimit = 180
const summaryStart = 'Article acheté : '
const originalHeading = '\n\n**Texte d’origine**\n\n'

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
    `${summaryStart}${clip(productName)}`,
    `Proposition : ${clip(offer)}${others > 0 ? ` (et ${others} autre${others > 1 ? 's' : ''})` : ''}`,
    !applied
      ? `À décider : ${clip(pointToVerify ?? 'confirmer ce rapprochement')} Examinez l’article dans Mon magasin.`
      : 'Rapprochements appliqués dans Mon magasin.'
  ].join('\n')
}

export function isThreeLineProductRequest(description: string | null): boolean {
  return description?.startsWith(summaryStart) === true
}

/** A request written before the three-line format keeps its first text below the summary. */
export function withOriginalRequestText(summary: string, previous: string | null): string {
  if (!previous?.trim()) {
    return summary
  }
  const original = previous.indexOf(originalHeading)
  const kept = !isThreeLineProductRequest(previous)
    ? `${originalHeading}${previous}`
    : original !== -1
      ? previous.slice(original)
      : ''
  return `${summary}${kept}`.slice(0, BOT_ITEM_LIMITS.description)
}

export function proposalEvidence(
  review: { candidates: readonly Pick<RestaurantProductProposalCandidate, 'evidence'>[] } | null
): string | null {
  return review?.candidates.map(({ evidence }) => evidence).join('\n\n') ?? null
}
