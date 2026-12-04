import {
  composeFullSkillGuide,
  normalizeGuideReference
} from '../../shared/skills/bundled/bundled-skill-guide-text'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { writeStdoutLine } from '../output/stdout-line'
import {
  loadCanonicalGuides,
  requireTopic,
  type BundledSkillGuide,
  type BundledSkillGuideReference
} from './bundled-skill-guide-table'
import {
  filterHostCapabilityBlocks,
  hasHostCapabilityBlocks,
  readEnabledHostCapabilities
} from './skill-guide-host-gate'

type GuideSelection = { full: boolean; reference: string | null; listReferences: boolean }
type HostGate = (markdown: string) => Promise<string>

// Query the host at most once, and only when the served text has host-gated blocks.
function createHostGate(ctx: HandlerContext): HostGate {
  let enabled: ReturnType<typeof readEnabledHostCapabilities> | undefined
  return async (markdown) => {
    if (!hasHostCapabilityBlocks(markdown)) {
      return markdown
    }
    enabled ??= readEnabledHostCapabilities(ctx)
    return filterHostCapabilityBlocks(markdown, await enabled)
  }
}

function resolveSelection(flags: Map<string, string | boolean>): GuideSelection {
  const full = flags.has('full')
  const listReferences = flags.get('references') === true
  const requested = flags.get('reference')
  const hasReference = flags.has('reference')
  if (listReferences && full) {
    throw new RuntimeClientError('invalid_argument', 'Use either --references or --full, not both.')
  }
  if (listReferences && hasReference) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use either --references or --reference, not both.'
    )
  }
  if (full && hasReference) {
    throw new RuntimeClientError('invalid_argument', 'Use either --full or --reference, not both.')
  }
  if (hasReference && (typeof requested !== 'string' || requested.trim().length === 0)) {
    throw new RuntimeClientError('invalid_argument', 'Missing required --reference')
  }
  return {
    full,
    reference: typeof requested === 'string' ? requested : null,
    listReferences
  }
}

function requireReferences(guide: BundledSkillGuide): readonly BundledSkillGuideReference[] {
  if (guide.references.length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Guide "${guide.name}" has no bundled references.`
    )
  }
  return guide.references
}

// A reference whose blocks are all withheld is not served at all.
async function servedReferences(
  guide: BundledSkillGuide,
  gate: HostGate
): Promise<BundledSkillGuideReference[]> {
  const references = await Promise.all(
    requireReferences(guide).map(async ({ name, markdown }) => ({
      name,
      markdown: await gate(markdown)
    }))
  )
  return references.filter((reference) => reference.markdown.trim().length > 0)
}

async function requireReference(
  guide: BundledSkillGuide,
  requested: string,
  gate: HostGate
): Promise<BundledSkillGuideReference> {
  const selector = normalizeGuideReference(requested)
  const match = requireReferences(guide).find((reference) => reference.name === selector)
  if (!match) {
    const available = (await servedReferences(guide, gate))
      .map((reference) => reference.name)
      .join(', ')
    throw new RuntimeClientError(
      'invalid_argument',
      `Unknown reference "${requested}" for ${guide.name}. Available: ${available}`
    )
  }
  const markdown = await gate(match.markdown)
  if (markdown.trim().length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Reference "${requested}" for ${guide.name} is unavailable: the Orca feature it covers is turned off on this host.`
    )
  }
  return { name: match.name, markdown }
}

export const SKILL_GUIDE_GET_HANDLER: Record<string, CommandHandler> = {
  'skills get': async (ctx) => {
    const { flags, json } = ctx
    const selection = resolveSelection(flags)
    const guides = await loadCanonicalGuides()
    const guide = requireTopic(flags, guides)
    const gate = createHostGate(ctx)

    if (selection.listReferences) {
      const names = (await servedReferences(guide, gate)).map((reference) => reference.name)
      writeStdoutLine(
        json ? JSON.stringify({ name: guide.name, references: names }, null, 2) : names.join('\n')
      )
      return
    }

    if (selection.reference !== null) {
      const reference = await requireReference(guide, selection.reference, gate)
      writeStdoutLine(
        json
          ? JSON.stringify(
              { name: guide.name, reference: reference.name, markdown: reference.markdown },
              null,
              2
            )
          : reference.markdown
      )
      return
    }

    const kernel = await gate(guide.markdown)
    const markdown =
      selection.full && guide.references.length > 0
        ? composeFullSkillGuide(kernel, await servedReferences(guide, gate))
        : kernel
    writeStdoutLine(
      json
        ? JSON.stringify({ name: guide.name, full: selection.full, markdown }, null, 2)
        : markdown
    )
  }
}
