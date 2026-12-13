export const restaurantProductIdentityOfferPredicate = `(
  link.provenance <> 'catalogue' OR link.relationship IS NULL OR link.relationship = 'identique'
  OR EXISTS (SELECT 1 FROM restaurantProductDefaultReferences selected
    WHERE selected.productId = link.productId AND selected.offerLinkId = link.id)
  OR EXISTS (SELECT 1 FROM restaurantPurchaseProductKeys purchased
    WHERE purchased.productId = link.productId
      AND purchased.identity = json_array(link.supplierId, 'catalogue', link.supplierProductId))
)`
