const finalOrderAction =
  /(?:checkout|payment|placeorder|submitorder|confirmorder|validateorder|createorder|purchase|paynow|chargecard|validercmd|validercommande|confirmercommande|envoyercommande)/i

export function isConnectorOrderSubmission(value: string): boolean {
  return finalOrderAction.test(value.replace(/[^A-Za-z]/g, ''))
}
