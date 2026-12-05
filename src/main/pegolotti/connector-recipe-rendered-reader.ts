import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'

export function connectorRecipeRenderedReader(
  manifest: PegolottiDeclarativeSupplierManifest,
  serve: (path: string) => Response
) {
  return async <T>(
    pagePath: string,
    responsePath: string,
    project: (value: unknown) => T
  ): Promise<T> => {
    const read = Object.values(manifest.renderedNetwork ?? {}).some(
      (source) => source.pagePath === pagePath && source.responsePath === responsePath
    )
    if (!read) {
      throw new Error('Lecture rendue hors contrat de recette.')
    }
    return project(await serve(pagePath).json())
  }
}
