import type { WebContents } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { SUPPLIER_PORTAL_DOM_WORLD_ID } from './supplier-portal-dom-world'
import { supplierObservationText } from './supplier-portal-observation-data'

const pollMs = 250
const emptyGraceMs = 3_000
const maximumWaitMs = 12_000
// Lazy routes start fetching after a timer or an idle callback: never settle right at load.
const minimumLoadedMs = 2_500

async function evaluate(contents: WebContents, code: string): Promise<unknown> {
  // Evaluation can stay pending while a document loads: a poll never waits on it.
  return Promise.race([
    contents.executeJavaScriptInIsolatedWorld(SUPPLIER_PORTAL_DOM_WORLD_ID, [{ code }]),
    delay(1_000).then(() => undefined)
  ]).catch(() => undefined)
}

/** Waits, bounded, until the page has stopped fetching and its text has stopped growing. */
export async function settleSupplierRenderedContent(
  contents: WebContents,
  capture: { idle: () => boolean },
  signal: AbortSignal
): Promise<{ timedOut: boolean }> {
  const started = Date.now()
  let previous = -1
  let stable = 0
  let loadedAt: number | undefined
  for (;;) {
    signal.throwIfAborted()
    if (contents.isDestroyed()) {
      return { timedOut: false }
    }
    const loading = contents.isLoading()
    loadedAt = loading ? undefined : (loadedAt ?? Date.now())
    const measured = loading
      ? -1
      : await evaluate(contents, 'document.body ? document.body.innerText.length : 0')
    const length = typeof measured === 'number' ? measured : -1
    stable = length >= 0 && length === previous ? stable + 1 : 0
    previous = length
    const elapsed = Date.now() - started
    if (
      capture.idle() &&
      stable >= 2 &&
      loadedAt !== undefined &&
      Date.now() - loadedAt >= minimumLoadedMs &&
      (length >= 200 || elapsed >= emptyGraceMs)
    ) {
      return { timedOut: false }
    }
    if (elapsed >= maximumWaitMs) {
      return { timedOut: true }
    }
    await delay(pollMs, undefined, { signal })
  }
}

const shadowContent = z.strictObject({
  text: z.string().max(8000),
  links: z
    .array(z.strictObject({ href: z.string().max(4096), label: z.string().max(300) }))
    .max(128)
})

// Web-component shops keep their content in open shadow roots, which a document snapshot skips.
const SHADOW_CONTENT_SCRIPT = `(() => {
  const texts = [];
  const links = [];
  let size = 0;
  let visited = 0;
  const visit = (root) => {
    for (const element of root.querySelectorAll('*')) {
      if (++visited > 20000) return;
      const shadow = element.shadowRoot;
      if (!shadow) continue;
      const walker = document.createTreeWalker(shadow, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node && size < 6000; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (parent && /^(SCRIPT|STYLE|TEMPLATE|TEXTAREA)$/.test(parent.tagName)) continue;
        const text = node.nodeValue.replace(/\\s+/g, ' ').trim();
        if (text) { texts.push(text); size += text.length + 1; }
      }
      for (const anchor of shadow.querySelectorAll('a[href]')) {
        if (links.length >= 128) break;
        links.push({
          href: String(anchor.href).slice(0, 4096),
          label: (anchor.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 300)
        });
      }
      visit(shadow);
    }
  };
  visit(document);
  return { text: texts.join(' ').slice(0, 6000), links };
})()`

/** Text and links of open shadow roots, for a page whose document snapshot came back nearly empty. */
export async function readSupplierShadowContent(contents: WebContents) {
  const parsed = shadowContent.safeParse(await evaluate(contents, SHADOW_CONTENT_SCRIPT))
  return parsed.success
    ? {
        text: supplierObservationText(parsed.data.text, 6000),
        links: parsed.data.links.map(({ href, label }) => ({
          href,
          label: supplierObservationText(label, 160)
        }))
      }
    : { text: '', links: [] }
}
