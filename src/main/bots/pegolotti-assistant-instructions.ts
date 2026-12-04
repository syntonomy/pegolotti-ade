import type { Bot } from '../../shared/bot-types'
import {
  BOT_TEMPLATES_PEGOLOTTI,
  isPegolottiBotTemplate
} from '../../shared/bots/bot-template-catalog/pegolotti'
import { distributionChannel } from '../../shared/distribution/distribution-policy'
import { PEGOLOTTI_NATIVE_ORCHESTRATION_GUIDANCE } from '../../shared/orchestration/pegolotti-native-orchestration-guidance'
import {
  composeFullSkillGuide,
  filterHostCapabilityBlocks,
  normalizeGuideReference
} from '../../shared/skills/bundled/bundled-skill-guide-text'
import { BOT_TEMPLATE_SKILL_TEXT } from './bot-template-skill-text'

export type PegolottiAssistantInstructionRequest = {
  nom: string
  complet?: boolean
  reference?: string
}

type InstructionBot = Pick<Bot, 'id' | 'paused' | 'pegolottiManagedRole' | 'templateId'>
export type PegolottiAssistantInstructionScope = { profileId: string; bot: InstructionBot }
export type PegolottiAssistantInstructionsReader = ReturnType<
  typeof createPegolottiAssistantInstructionsReader
>

function admitted(
  scope: PegolottiAssistantInstructionScope | null
): scope is PegolottiAssistantInstructionScope {
  return Boolean(
    scope?.profileId &&
    !scope.bot.paused &&
    (scope.bot.pegolottiManagedRole || isPegolottiBotTemplate(scope.bot.templateId))
  )
}

export function createPegolottiAssistantInstructionsReader(
  current: () => PegolottiAssistantInstructionScope | null
) {
  const first = current()
  const original = first ? { profileId: first.profileId, bot: { ...first.bot } } : null
  return async (
    { nom, complet = false, reference }: PegolottiAssistantInstructionRequest,
    signal?: AbortSignal
  ) => {
    const scope = current()
    const assertCurrent = () => {
      signal?.throwIfAborted()
      const next = current()
      if (
        !admitted(original) ||
        !admitted(scope) ||
        !admitted(next) ||
        next.profileId !== original.profileId ||
        next.profileId !== scope.profileId ||
        next.bot.id !== original.bot.id ||
        next.bot.id !== scope.bot.id ||
        next.bot.templateId !== original.bot.templateId ||
        next.bot.pegolottiManagedRole !== original.bot.pegolottiManagedRole ||
        next.bot.templateId !== scope.bot.templateId ||
        next.bot.pegolottiManagedRole !== scope.bot.pegolottiManagedRole
      ) {
        throw new Error('assistant_instructions_unavailable')
      }
    }
    assertCurrent()
    if (complet && reference !== undefined) {
      throw new Error('assistant_instructions_selection_invalid')
    }
    if (nom === 'orchestration' || nom === 'orca-cli') {
      const { BUNDLED_SKILL_GUIDES } =
        await import('../../shared/skills/bundled/bundled-skill-guides.js')
      assertCurrent()
      const guide = BUNDLED_SKILL_GUIDES.find((entry) => entry.name === nom)
      if (!guide) {
        throw new Error('assistant_instructions_unavailable')
      }
      const enabled = new Set<string>()
      const references = guide.references
        .map((entry) => ({
          name: entry.name,
          markdown: filterHostCapabilityBlocks(entry.markdown, enabled)
        }))
        .filter((entry) => entry.markdown.trim().length > 0)
      const selected =
        reference === undefined
          ? undefined
          : references.find((entry) => entry.name === normalizeGuideReference(reference))
      if (reference !== undefined && !selected) {
        throw new Error('assistant_instructions_reference_unavailable')
      }
      const kernel = filterHostCapabilityBlocks(guide.markdown, enabled)
      const markdown =
        selected?.markdown ?? (complet ? composeFullSkillGuide(kernel, references) : kernel)
      assertCurrent()
      return {
        nom: guide.name,
        source: 'bundled-guide' as const,
        complet,
        reference: selected?.name ?? null,
        references: references.map((entry) => entry.name),
        markdown:
          distributionChannel === 'mac-app-store'
            ? `${PEGOLOTTI_NATIVE_ORCHESTRATION_GUIDANCE}\n\n${markdown}`
            : markdown
      }
    }
    const template = BOT_TEMPLATES_PEGOLOTTI.find((entry) => entry.id === scope?.bot.templateId)
    const skill = template?.skills.find((name) => name === nom)
    if (!skill || reference !== undefined) {
      throw new Error('assistant_instructions_topic_unavailable')
    }
    assertCurrent()
    return {
      nom: skill,
      source: 'assistant-template' as const,
      complet,
      reference: null,
      references: [],
      markdown: BOT_TEMPLATE_SKILL_TEXT[skill]
    }
  }
}
