/** Treasury slice extracted from Panier Lab v25/v36. See docs/SOURCE-TREASURY.md. */
const paths = ['availableAmount', 'reserveAmount', 'taxBasis']
const clone = (value) => (value === undefined ? undefined : structuredClone(value))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export class TreasurySettingsValidationError extends Error {
  constructor(errors) {
    super(errors.join('\n'))
    this.name = 'TreasurySettingsValidationError'
    this.code = 'invalid_input'
    this.errors = errors
  }
}

export class TreasurySettingsConflictError extends Error {
  constructor() {
    super(
      'Ces données communes ont été modifiées dans une autre session. Rechargez-les avant de les enregistrer.'
    )
    this.name = 'TreasurySettingsConflictError'
    this.code = 'conflict'
  }
}

export function defaultTreasurySettings() {
  return { treasury: { availableAmount: null, reserveAmount: 0, taxBasis: 'TTC' } }
}

/** Native no-coercion validation; available may be negative, reserve may not. */
export function validateTreasurySettings(input = {}) {
  const errors = [],
    warnings = []
  const object = (value, path) => {
    if (value == null) {
      return {}
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`${path} : objet attendu.`)
      return {}
    }
    return value
  }
  const number = (
    value,
    path,
    { nullable = true, fallback = null, min = 0, max = Infinity } = {}
  ) => {
    if (value === undefined) {
      return fallback
    }
    if (value === null && nullable) {
      return null
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      errors.push(
        `${path} : nombre fini ${min === -Infinity ? '' : `≥ ${min} `}${Number.isFinite(max) ? `et ≤ ${max} ` : ''}attendu${nullable ? ' (ou null)' : ''}.`
      )
      return fallback
    }
    return value
  }
  const source = object(input, 'settings'),
    treasury = object(source.treasury, 'treasury')
  const settings = {
    treasury: {
      availableAmount: number(treasury.availableAmount, 'treasury.availableAmount', {
        min: -Infinity
      }),
      reserveAmount: number(treasury.reserveAmount, 'treasury.reserveAmount', {
        nullable: false,
        fallback: 0
      }),
      taxBasis: treasury.taxBasis === undefined ? 'TTC' : treasury.taxBasis
    }
  }
  if (settings.treasury.taxBasis !== 'TTC') {
    errors.push('treasury.taxBasis : TTC requis pour les dépenses de trésorerie.')
  }
  return { settings, valid: errors.length === 0, errors, warnings }
}

/** Returns this module's owned settings only; enabled belongs to each cart. */
export function normalizeTreasurySettings(input = {}) {
  const result = validateTreasurySettings(input)
  if (!result.valid) {
    throw new TreasurySettingsValidationError(result.errors)
  }
  return result.settings
}

/** A partial edit preserves absent values; explicit null clears available only. */
export function mergeTreasurySettings(current, patch = {}) {
  const result = normalizeTreasurySettings(current)
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new TreasurySettingsValidationError(['settings : objet attendu.'])
  }
  if (
    Object.hasOwn(patch, 'treasury') &&
    (patch.treasury === null || typeof patch.treasury !== 'object' || Array.isArray(patch.treasury))
  ) {
    throw new TreasurySettingsValidationError(['treasury : objet attendu.'])
  }
  for (const key of paths) {
    if (Object.hasOwn(patch.treasury || {}, key)) {
      result.treasury[key] = clone(patch.treasury[key])
    }
  }
  return normalizeTreasurySettings(result)
}

export function treasuryResourceFingerprintV36(workspace) {
  return JSON.stringify(paths.map((key) => workspace?.treasury?.[key]))
}

/** Native three-way shared-resource edit merge, restricted to owned fields. */
export function mergeTreasuryResourceEditsV36(current, initial, draft) {
  const result = clone(current) || { treasury: {} }
  result.treasury ??= {}
  for (const key of paths) {
    const before = initial?.treasury?.[key],
      next = draft?.treasury?.[key],
      remote = current?.treasury?.[key]
    if (same(before, next)) {
      continue
    }
    if (!same(before, remote) && !same(next, remote)) {
      throw new TreasurySettingsConflictError()
    }
    result.treasury[key] = clone(next)
  }
  return normalizeTreasurySettings(result)
}

const finite = (value) => typeof value === 'number' && Number.isFinite(value)
const nonnegative = (value) => finite(value) && value >= 0
const money = (value) => Math.round((value + Number.EPSILON) * 100) / 100
// Unchanged finite-decimal helpers from opportunity-logistics-v25.mjs.
function decimalParts(value) {
  if (!finite(value)) {
    throw new TypeError('Nombre décimal fini requis.')
  }
  const [coefficient, exponentText = '0'] = String(value).toLowerCase().split('e')
  const negative = coefficient.startsWith('-'),
    unsigned = coefficient.replace(/^[-+]/, '')
  const [whole, fraction = ''] = unsigned.split('.')
  let numerator = BigInt(whole + fraction || '0') * (negative ? -1n : 1n),
    scale = fraction.length - Number(exponentText)
  if (scale < 0) {
    numerator *= 10n ** BigInt(-scale)
    scale = 0
  }
  return { numerator, scale }
}
function decimalAlign(a, b) {
  const scale = Math.max(a.scale, b.scale)
  return {
    a: a.numerator * 10n ** BigInt(scale - a.scale),
    b: b.numerator * 10n ** BigInt(scale - b.scale),
    scale
  }
}
function decimalAddParts(a, b) {
  const aligned = decimalAlign(a, b)
  return { numerator: aligned.a + aligned.b, scale: aligned.scale }
}
function decimalCompareParts(a, b) {
  const aligned = decimalAlign(a, b)
  return aligned.a < aligned.b ? -1 : aligned.a > aligned.b ? 1 : 0
}
function decimalNumber(value) {
  const negative = value.numerator < 0n,
    digits = (negative ? -value.numerator : value.numerator)
      .toString()
      .padStart(value.scale + 1, '0')
  const text = value.scale
    ? `${digits.slice(0, -value.scale)}.${digits.slice(-value.scale)}`
    : digits
  const answer = Number((negative ? '-' : '') + text)
  if (!finite(answer)) {
    throw new RangeError('Somme ou produit décimal hors de la plage numérique.')
  }
  return answer
}

/** Extracted diagnostic helper, never an exposed basket calculator.
 * Carts alone supplies enabled and the complete payable TTC totalCash.
 * Economic costs, time value and deferred benefits are not inputs.
 */
export function evaluateTreasuryControlV25({
  enabled = false,
  treasury = {},
  totalCash = null
} = {}) {
  const result = { status: 'feasible', feasible: true, issues: [], warnings: [], checks: [] }
  const add = (kind, code, message, details = {}) =>
    result.issues.push({ kind, code, message, ...details })
  if (enabled) {
    const { availableAmount, reserveAmount, taxBasis } = treasury
    if (
      !finite(availableAmount) ||
      !nonnegative(reserveAmount) ||
      !finite(totalCash) ||
      totalCash < 0 ||
      taxBasis !== 'TTC'
    ) {
      add(
        'unknown',
        'missing_treasury_inputs',
        'Contrôle trésorerie activé : disponible, réserve et décaissement TTC connus requis.'
      )
    } else {
      const rawRemainingParts = decimalAddParts(
          decimalParts(availableAmount),
          decimalParts(-totalCash)
        ),
        rawRemaining = decimalNumber(rawRemainingParts),
        remaining = money(rawRemaining),
        feasible = decimalCompareParts(rawRemainingParts, decimalParts(reserveAmount)) >= 0
      result.checks.push({
        kind: 'treasury',
        taxBasis: 'TTC',
        availableAmount,
        reserveAmount,
        totalCash,
        remaining,
        rawRemaining,
        status: feasible ? 'passed' : 'blocked'
      })
      if (!feasible) {
        add(
          'blocked',
          'treasury_exceeded',
          `Solde exact ${rawRemaining} inférieur à la réserve ${reserveAmount}.`,
          { remaining, rawRemaining, reserveAmount }
        )
      }
    }
  } else {
    result.checks.push({ kind: 'treasury', status: 'disabled' })
  }
  result.status = result.issues.some((issue) => issue.kind === 'blocked')
    ? 'infeasible'
    : result.issues.length
      ? 'incomplete'
      : 'feasible'
  result.feasible = result.status === 'incomplete' ? null : result.status === 'feasible'
  return result
}
