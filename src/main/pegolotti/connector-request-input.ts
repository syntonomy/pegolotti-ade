import * as z from 'zod'

export const connectorRequestInput = z.strictObject({
  name: z
    .string()
    .trim()
    .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} &.'\u2019()-]{0,79}$/u),
  portal: z.string().trim().min(1).max(512),
  nextVersion: z
    .boolean()
    .optional()
    .describe(
      'Only when the owner explicitly asks to update an already active connector: prepare its next version.'
    )
})

export function validatePegolottiConnectorRequest(input: unknown) {
  const parsed = connectorRequestInput.safeParse(input)
  if (!parsed.success) {
    throw new Error('Vérifie le nom du fournisseur et l’adresse de son portail.')
  }
  const url = parsePegolottiConnectorPortal(parsed.data.portal)
  if (!url) {
    throw new Error('Indique l’adresse HTTPS du portail officiel du fournisseur.')
  }
  return {
    name: parsed.data.name,
    origin: url.origin,
    portal: url.href,
    nextVersion: parsed.data.nextVersion === true
  }
}

export function parsePegolottiConnectorPortal(value: string): URL | null {
  const url = URL.parse(value)
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(url.hostname) ||
    /\.(?:local|localhost|internal|test|example|invalid)$/i.test(url.hostname)
  ) {
    return null
  }
  return url
}
