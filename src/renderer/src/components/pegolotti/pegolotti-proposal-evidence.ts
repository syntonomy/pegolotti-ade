import { formatPegolottiDate } from './pegolotti-format'

export type PegolottiProposalEvidence = {
  proofs: string | null
  toVerify: string | null
  conversion: string | null
}

const SECTIONS = [
  ['conversion', 'Conversion à vérifier '],
  ['toVerify', 'À vérifier '],
  ['proofs', 'Preuves ']
] as const
// Header and provenance lines duplicate the structured offer fields shown beside the evidence.
const HIDDEN_LINE =
  /^(?:Achat source |Référence .* · Relevé |(?:Produit identique|Autre conditionnement|Alternative) · )/
// `x12`, `x24` or `x1000` count the units in a pack: they are evidence, not identifiers.
const INTERNAL_ID = /\b(?!x\d+\b)[a-z]{1,4}\d+(?:\/\d+:\d+)?\b(?:\s*:(?!\S))?\s*/g
const ISO_TIMESTAMP = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z\b/g
const TECHNICAL_TOKEN = /(?:\w+\/)*\b[a-z]+[A-Z]\w*(?:\/\w+)*|\bundefined\b/g
const UNKNOWN_VALUE = /\bnull\b/g
const HAS_UNKNOWN_VALUE = /\bnull\b/

/** A clause keeps its readable words; one made only of field names and empty values goes. */
function readableClause(clause: string): string | null {
  const text = clause.replace(TECHNICAL_TOKEN, '')
  if (text === clause && !HAS_UNKNOWN_VALUE.test(clause)) {
    return clause
  }
  const words = text.replace(UNKNOWN_VALUE, '').match(/\p{L}{2,}/gu) ?? []
  return words.length < 2 ? null : text.replace(UNKNOWN_VALUE, 'à préciser')
}

export function readablePegolottiEvidenceText(text: string): string {
  return text
    .replace(INTERNAL_ID, '')
    .replace(ISO_TIMESTAMP, (value) => formatPegolottiDate(value))
    .split(/(?<=[.;!?])\s+/)
    .flatMap((clause) => readableClause(clause) ?? [])
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*;\s*$/, '.')
    .trim()
}

export function parsePegolottiProposalEvidence(evidence: string): PegolottiProposalEvidence {
  const parsed: Record<keyof PegolottiProposalEvidence, string[]> = {
    proofs: [],
    toVerify: [],
    conversion: []
  }
  let structured = false
  for (const line of evidence.split('\n')) {
    const section = SECTIONS.find(([, prefix]) => line.startsWith(prefix))
    if (section) {
      structured = true
      parsed[section[0]].push(line.slice(section[1].length))
    } else if (HIDDEN_LINE.test(line)) {
      structured = true
    } else if (line.trim()) {
      parsed.proofs.push(line)
    }
  }
  const readable = (lines: string[]) => readablePegolottiEvidenceText(lines.join(' ')) || null
  return {
    proofs: readable(structured ? parsed.proofs : [evidence]),
    toVerify: readable(parsed.toVerify),
    conversion: readable(parsed.conversion)
  }
}
