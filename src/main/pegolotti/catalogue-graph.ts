import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueGraph } from '../../shared/pegolotti-catalogue-graph'
import type Database from '../sqlite/sync-database'
import { layoutCatalogueGraph } from './catalogue-graph-layout'
import { catalogueGraphNode, catalogueSimilarityEdges } from './catalogue-similarity'
import { readPegolottiCatalogueProduct } from './product-measurements'

const computed = new WeakMap<Database, { fingerprint: string; graph: PegolottiCatalogueGraph }>()

export function readCatalogueGraph(
  db: Database,
  supplierIds: readonly PegolottiLiveSupplierId[]
): PegolottiCatalogueGraph {
  const suppliers = [...new Set(supplierIds)].sort()
  const scope = suppliers.map(() => '?').join(', ') || 'NULL'
  const fingerprint = JSON.stringify(
    db
      .prepare(`
        SELECT supplierId, count(*) AS products, max(scanId) AS scan, total(length(document)) AS size
        FROM supplierCatalogueProducts WHERE supplierId IN (${scope})
        GROUP BY supplierId ORDER BY supplierId
      `)
      .all(...suppliers)
  )
  const cached = computed.get(db)
  if (cached?.fingerprint === fingerprint) {
    return cached.graph
  }
  const products = db
    .prepare(`
      SELECT supplierId, document FROM supplierCatalogueProducts
      WHERE supplierId IN (${scope}) AND json_valid(document) ORDER BY supplierId, id
    `)
    .all(...suppliers)
    .flatMap(({ supplierId, document }) => {
      const supplier = suppliers.find((id) => id === supplierId)
      return supplier ? [{ ...readPegolottiCatalogueProduct(document), supplierId: supplier }] : []
    })
  const nodes = products.map(catalogueGraphNode)
  const edges = catalogueSimilarityEdges(products, nodes)
  const graph = {
    ...layoutCatalogueGraph(nodes, edges),
    edges,
    computedAt: new Date().toISOString()
  }
  computed.set(db, { fingerprint, graph })
  return graph
}
