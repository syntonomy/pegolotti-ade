import type { WebContents } from 'electron'
import { z } from 'zod'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'
import { SUPPLIER_PORTAL_DOM_WORLD_ID } from './supplier-portal-dom-world'

const supplierSignInControlLabel =
  /^(?:(?:me|se) connecter|connexion|s[’']identifier|identification|log ?in|sign ?in|anmelden|accedi|acceder|iniciar sesi[oó]n|inloggen|entrar)$/i

// Buttons outside any form: a click navigates or opens the site's sign-in, it never submits fields.
const candidates = `[...document.querySelectorAll('button,[role="button"],a:not([href])')].filter((node) =>
  !node.closest('form') && !node.disabled && node.getClientRects().length > 0 &&
  getComputedStyle(node).visibility !== 'hidden')`
const label = `(node) => (node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 160)`

const controlsScript = `(() => {
  const label = ${label};
  return [...new Set(${candidates}.map(label))].filter((text) => ${supplierSignInControlLabel}.test(text)).slice(0, 4);
})()`

/** Labels of the page's visible sign-in controls that carry no address. */
export async function readSupplierSignInControls(contents: WebContents): Promise<string[]> {
  try {
    return z
      .array(z.string().max(160))
      .max(4)
      .parse(await readSupplierPortalIsolatedScript(contents, controlsScript))
  } catch {
    return []
  }
}

/** One click on the sign-in control carrying that label; nothing is typed. */
export async function activateSupplierSignInControl(
  contents: Pick<WebContents, 'executeJavaScriptInIsolatedWorld'>,
  control: string
): Promise<boolean> {
  if (!supplierSignInControlLabel.test(control)) {
    return false
  }
  return (
    (await contents.executeJavaScriptInIsolatedWorld(
      SUPPLIER_PORTAL_DOM_WORLD_ID,
      [
        {
          code: `(() => {
    const label = ${label};
    const node = ${candidates}.find((candidate) => label(candidate) === ${JSON.stringify(control)});
    if (!node) return false;
    node.click();
    return true;
  })()`
        }
      ],
      true
    )) === true
  )
}
