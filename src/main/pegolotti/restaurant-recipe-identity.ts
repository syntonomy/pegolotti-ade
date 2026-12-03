import { createHash } from 'node:crypto'

export const localRecipeBinding = createHash('sha256')
  .update('pegolotti-local-recipes')
  .digest('hex')
