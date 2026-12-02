import * as z from 'zod'
import { pegolottiTreasuryViewVersion } from '../../shared/pegolotti-treasury-budget'

const edit = {
  expectedRevision: z.int().nonnegative(),
  commandId: z.uuid()
}

export const storageZonesInput = z.object({
  ...edit,
  zones: z
    .array(
      z.object({
        id: z.string().min(1).max(240),
        name: z.string().max(240),
        capacity: z.number().nonnegative().nullable(),
        occupied: z.number().nonnegative().nullable(),
        storageRegime: z.enum(['ambient', 'chilled', 'frozen']).nullable(),
        unit: z.enum(['m3', 'pallet', 'kg'])
      })
    )
    .max(300)
})

export const treasuryBudgetInput = z.strictObject({
  ...edit,
  expectedView: pegolottiTreasuryViewVersion,
  availableAmount: z.number().nullable(),
  reserveAmount: z.number().nonnegative()
})
