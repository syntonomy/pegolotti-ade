import type { BotProposal } from '../../../../shared/bots/bot-proposal'
import type { NewBotProposalDraft } from './NewBotProposalFields'

type NewBotDraft = NewBotProposalDraft & { purpose: string }

export const draftOf = (proposal: BotProposal | undefined, purpose?: string): NewBotDraft => ({
  purpose: proposal?.purpose ?? purpose ?? '',
  watches: proposal?.watches,
  does: proposal?.does,
  reports: proposal?.reports
})

// An emptied field drops out of the new bot's SOUL.md.
const trimmedDraft = (draft: NewBotProposalDraft): NewBotProposalDraft => ({
  watches: draft.watches?.trim() || undefined,
  does: draft.does?.trim() || undefined,
  reports: draft.reports?.trim() || undefined
})

/** What the new bot is made from: the proposal as edited, or a typed purpose on its own. Either seeds
 *  SOUL.md; a cleared purpose keeps the proposal's, which its other lines need. */
export function editedProposal(
  proposal: BotProposal | undefined,
  draft: NewBotDraft,
  name: string
): BotProposal | null {
  const purpose = draft.purpose.trim()
  if (proposal) {
    return { ...proposal, ...trimmedDraft(draft), name, purpose: purpose || proposal.purpose }
  }
  return purpose ? { name, purpose } : null
}
