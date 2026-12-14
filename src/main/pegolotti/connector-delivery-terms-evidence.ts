import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import {
  deliveryTermsSources,
  type PegolottiSupplierDeliveryTerms
} from '../../shared/pegolotti-supplier-delivery-terms'
import type { ConnectorManifestIssue } from './connector-candidate-manifest'
import type { ConnectorCapabilityEvidence } from './connector-observed-capabilities'
import { supplierObservationText } from './supplier-portal-observation-data'

const deliveryCue =
  /\b(?:franco|frais\s+de\s+(?:livraison|port|transport)|(?:jours?|zones?)\s+de\s+livraison|livr\p{L}*\s+(?:offerte|gratuite|du|le|les|en|sous|chaque|à\s+partir|avant)|command\p{L}*\s+(?:pass\p{L}*\s+)?avant|free\s+(?:delivery|shipping)|deliver(?:y|ed)\s+(?:fee|days?|charges?|on|every|from)|shipping\s+(?:fee|costs?)|order\s+(?:by|before))/iu
const deliveryValue =
  /\d[\d\s.,]*\s?(?:€|eur\b)|€\s?\d|\b(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\b(?:[01]?\d|2[0-3])\s?(?:h|:)\s?[0-5]?\d?\b/iu

/** Sentences of a page that publish delivery terms (cue plus amount, weekday or time). */
export function connectorDeliveryTermSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\s*[\n•|]\s*/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => deliveryCue.test(sentence) && deliveryValue.test(sentence))
}

// Records only that the page publishes terms; the agent reports their values with sources.
export function observeConnectorDeliveryTerms(
  text: string,
  source: string
): { capabilities: ConnectorCapabilityEvidence[]; deliveryText?: string } {
  const sentences = connectorDeliveryTermSentences(text)
  if (!sentences.length) {
    return { capabilities: [] }
  }
  return {
    capabilities: [{ capability: 'deliveryTerms', state: 'verified', source }],
    deliveryText: supplierObservationText([...new Set(sentences)].join(' '), 2000)
  }
}

export function withConnectorDeliveryTerms(
  capabilities: ConnectorCapabilityEvidence[],
  text: string,
  source: string
): { capabilities?: ConnectorCapabilityEvidence[]; deliveryText?: string } {
  const delivery = observeConnectorDeliveryTerms(text, source)
  const all = [...capabilities, ...delivery.capabilities]
  return {
    ...(all.length && { capabilities: all }),
    ...(delivery.deliveryText && { deliveryText: delivery.deliveryText })
  }
}

// A site-wide delivery banner must not crowd the bounded evidence out of other capabilities.
export function admitsConnectorCapabilityEvidence(
  evidence: ReadonlyMap<string, ConnectorCapabilityEvidence>,
  fact: ConnectorCapabilityEvidence
): boolean {
  return (
    evidence.size < 128 &&
    (fact.capability !== 'deliveryTerms' ||
      [...evidence.values()].filter(({ capability }) => capability === 'deliveryTerms').length < 12)
  )
}

// Recorded delivery terms must cite pages ADE itself read during this authoring.
export function connectorDeliveryTermsSourceIssues(
  manifest: PegolottiConnectorManifest,
  observed: Iterable<string>,
  activeTerms?: PegolottiSupplierDeliveryTerms
): ConnectorManifestIssue[] {
  const read = new Set(observed)
  const kept = new Set(deliveryTermsSources(activeTerms))
  const unread = deliveryTermsSources(manifest.deliveryTerms).filter(
    (source) => !kept.has(source) && !read.has(new URL(source).pathname)
  )
  return unread.length
    ? [
        {
          path: ['deliveryTerms'],
          code: 'delivery-terms-source-unobserved',
          message: `Ouvre d’abord ces pages avec observer_portail_fournisseur : ${unread.join(', ')}. Les conditions de livraison doivent citer des pages lues pendant cette construction.`
        }
      ]
    : []
}
