import * as z from 'zod'
import { isPegolottiLiveSupplierId } from './pegolotti'

export const pegolottiConnectorIdSchema = z.templateLiteral([
  'connector-',
  z.string().regex(/^[a-f0-9]{16}$/)
])

export const pegolottiLiveSupplierIdSchema = z.string().refine(isPegolottiLiveSupplierId)
