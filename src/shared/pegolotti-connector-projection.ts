import * as z from 'zod'

const unsafeKeys = new Set(['__proto__', 'prototype', 'constructor'])
const key = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => !unsafeKeys.has(value))
export const connectorProjectionPathSchema = z.array(key).max(8)
const path = connectorProjectionPathSchema
const scalar = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])
const conversion = z.enum(['string', 'number', 'euro-cents', 'iso-date'])
const htmlName = z.string().regex(/^[A-Za-z][A-Za-z0-9:_.-]{0,79}$/)
export const connectorScriptId = z.string().regex(/^[A-Za-z0-9_$:.][A-Za-z0-9_$:.-]{0,79}$/)

export const connectorHtmlSelectorSchema = z
  .strictObject({
    tag: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,39}$/)
      .optional(),
    id: connectorScriptId.optional(),
    className: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,80}$/)
      .optional(),
    hasAttribute: htmlName.optional()
  })
  .refine(({ tag, id, className, hasAttribute }) => Boolean(tag || id || className || hasAttribute))

type Scalar = z.infer<typeof scalar>
type FieldConversion = {
  convert?: z.infer<typeof conversion>
  values?: Record<string, Scalar>
  fallback?: Scalar
}
export type ConnectorHtmlSelector = z.infer<typeof connectorHtmlSelectorSchema>
export type ConnectorProjection =
  | ({ kind: 'get'; path: string[] } & FieldConversion)
  | { kind: 'literal'; value: Scalar }
  | { kind: 'record'; path?: string[]; fields: Record<string, ConnectorProjection> }
  | { kind: 'list'; path: string[]; item: ConnectorProjection }
  | { kind: 'list'; selector: ConnectorHtmlSelector; item: ConnectorProjection }
  | ({
      kind: 'element'
      selector?: ConnectorHtmlSelector
      take: 'text' | 'attribute' | 'exists'
      attribute?: string
      jsonPath?: string[]
    } & FieldConversion)

const convertField = {
  convert: conversion.optional(),
  values: z.record(key, scalar).optional(),
  fallback: scalar.optional()
}

const expression: z.ZodType<ConnectorProjection> = z.lazy(() =>
  z.union([
    z.strictObject({ kind: z.literal('get'), path, ...convertField }),
    z.strictObject({ kind: z.literal('literal'), value: scalar }),
    z.strictObject({
      kind: z.literal('record'),
      path: path.optional(),
      fields: z.record(key, expression)
    }),
    z.strictObject({ kind: z.literal('list'), path, item: expression }),
    z.strictObject({
      kind: z.literal('list'),
      selector: connectorHtmlSelectorSchema,
      item: expression
    }),
    z
      .strictObject({
        kind: z.literal('element'),
        selector: connectorHtmlSelectorSchema.optional(),
        take: z.enum(['text', 'attribute', 'exists']),
        attribute: htmlName.optional(),
        jsonPath: path.min(1).optional(),
        ...convertField
      })
      .refine(
        (value) =>
          (value.take === 'attribute') === Boolean(value.attribute) &&
          (!value.jsonPath || value.take === 'attribute')
      )
  ])
)

function boundedDefinition(value: unknown): boolean {
  const pending = [{ value, depth: 0 }]
  let visited = 0
  while (pending.length > 0) {
    const entry = pending.pop()!
    if (++visited > 1500 || entry.depth > 24) {
      return false
    }
    if (typeof entry.value === 'object' && entry.value !== null) {
      for (const child of Object.values(entry.value)) {
        pending.push({ value: child, depth: entry.depth + 1 })
      }
    }
  }
  return true
}

export const connectorProjectionSchema = z.custom<unknown>(boundedDefinition).pipe(expression)

export function connectorResponseRoles<T extends z.ZodType>(schema: T) {
  return z.strictObject({
    account: schema.optional(),
    catalogue: schema.optional(),
    offer: schema.optional(),
    orders: schema.optional(),
    invoices: schema.optional(),
    cart: schema.optional()
  })
}

export type ConnectorResponseRole = keyof ReturnType<typeof connectorResponseRoles>['shape']

export const connectorResponseRoleNames = [
  'account',
  'catalogue',
  'offer',
  'orders',
  'invoices',
  'cart'
] as const satisfies readonly ConnectorResponseRole[]

export function validateConnectorResponseProjections(
  {
    responses,
    programs,
    htmlDom,
    htmlJson,
    renderedNetwork
  }: {
    responses?: Partial<Record<ConnectorResponseRole, ConnectorProjection>>
    programs?: Partial<Record<ConnectorResponseRole, unknown>>
    htmlDom?: Partial<Record<ConnectorResponseRole, true>>
    htmlJson?: Partial<Record<ConnectorResponseRole, string>>
    renderedNetwork?: Partial<Record<ConnectorResponseRole, unknown>>
  },
  context: z.RefinementCtx
): void {
  for (const role of connectorResponseRoleNames) {
    if (programs?.[role] && (responses?.[role] || htmlJson?.[role] || renderedNetwork?.[role])) {
      context.addIssue({
        code: 'custom',
        path: ['programs', role],
        message: 'Le programme fournit seul la réponse de ce rôle, sans autre transformation.'
      })
    }
    if (htmlDom?.[role] && (htmlJson?.[role] || (!responses?.[role] && !programs?.[role]))) {
      context.addIssue({
        code: 'custom',
        path: ['htmlDom', role],
        message: 'La lecture HTML demande sa propre extraction.'
      })
    }
  }
  const account = responses?.account
  if (account?.kind === 'record') {
    const id = account.fields.id
    if (
      !id ||
      (id.kind !== 'get' && (id.kind !== 'element' || id.take === 'exists')) ||
      id.values ||
      id.fallback !== undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['responses', 'account', 'fields', 'id'],
        message: 'L’identifiant du compte doit être lu sur le portail.'
      })
    }
  }
}
