import * as z from 'zod'

export const PEGOLOTTI_RECIPE_IMPORT_MAX_BYTES = 8 * 1024 * 1024
export const PEGOLOTTI_RECIPE_IMPORT_MAX_PAGES = 6
export const pegolottiRecipeImportId = z.string().regex(/^[a-f0-9]{64}$/u)

export const pegolottiRecipeImportInput = z
  .strictObject({
    profileId: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(240),
    format: z.enum(['pdf', 'png']),
    pages: z.int().min(1).max(PEGOLOTTI_RECIPE_IMPORT_MAX_PAGES),
    contentBase64: z
      .string()
      .min(1)
      .max(Math.ceil(PEGOLOTTI_RECIPE_IMPORT_MAX_BYTES / 3) * 4)
  })
  .refine((source) => source.format !== 'png' || source.pages === 1)

export type PegolottiRecipeImportInput = z.infer<typeof pegolottiRecipeImportInput>
export type PegolottiRecipeImportSource = {
  importId: string
  name: string
  format: 'pdf' | 'png'
  pages: number
}
