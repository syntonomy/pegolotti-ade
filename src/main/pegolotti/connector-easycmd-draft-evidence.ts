import type { createConnectorObservationSession } from './connector-portal-observation'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import { easyCmdCataloguePaths } from './easycmd-catalogue-reader'
import { easyCmdCartPaths, readEasyCmdDraftForm } from './easycmd-cart-reader'
import {
  describeConnectorPortalScripts,
  describeConnectorPortalScriptRoutes,
  maxConnectorPortalScriptBytes
} from './connector-portal-script-evidence'
import { attribute, elements, parseHtml, rawText } from './supplier-html'
import { SupplierPortalContractError } from './supplier-failure-log'

export function hasEasyCmdDraftScriptRoutes(sources: readonly string[], page: URL): boolean {
  const routes = sources.flatMap((source) => describeConnectorPortalScriptRoutes(source, page))
  const post = (path: string) =>
    routes.some((route) => route.path === path && route.method === 'POST')
  const source = sources.join('\n')
  return (
    post(easyCmdCataloguePaths.preparation) &&
    post(easyCmdCartPaths.quantity) &&
    /["']saveCmdBtn["']|&saveCmdBtn=/u.test(source) &&
    (post(easyCmdCartPaths.add) ||
      (/\burl_addArticle\s*=\s*["']\/Home\/addArticleToCommande["']/u.test(source) &&
        /\baddArticlesToCommandeLigne\s*\(\s*url_addArticle\s*,/u.test(source) &&
        /\bfunction\s+addArticlesToCommandeLigne\s*\(\s*url_addArticle\s*,/u.test(source) &&
        sources.some((script) =>
          describeConnectorPortalScriptRoutes(
            script.replace(/\burl\s*:\s*url_addArticle\b/gu, `url: "${easyCmdCartPaths.add}"`),
            page
          ).some((route) => route.path === easyCmdCartPaths.add && route.method === 'POST')
        )))
  )
}

export function createEasyCmdDraftDiscovery(
  observation: ReturnType<typeof createConnectorObservationSession>,
  origin: string,
  isConnected: () => boolean
) {
  return async (isCurrent: () => boolean) => {
    const assertCurrent = () => {
      if (!isConnected() || !isCurrent()) {
        throw new SupplierPortalContractError('La session du brouillon fournisseur a changé.')
      }
    }
    const read = async (path: string, script = false) => {
      assertCurrent()
      const url = new URL(path, origin)
      const response = await observation.session.read(
        url.href,
        script ? 'application/javascript, text/javascript' : 'text/html'
      )
      assertCurrent()
      if (
        !response.ok ||
        response.redirected ||
        response.url !== url.href ||
        !(
          script
            ? /^(?:application|text)\/(?:x-)?(?:java|ecma)script\b/iu
            : /^(?:text\/html|application\/xhtml\+xml)\b/iu
        ).test(response.headers.get('content-type') ?? '')
      ) {
        throw new SupplierPortalContractError('La source du brouillon fournisseur est illisible.')
      }
      const bytes = await response.arrayBuffer()
      assertCurrent()
      if (bytes.byteLength > (script ? maxConnectorPortalScriptBytes : 4 * 1024 * 1024)) {
        throw new SupplierPortalContractError('La source du brouillon dépasse la taille permise.')
      }
      return new TextDecoder().decode(bytes)
    }
    const path = easyCmdCataloguePaths.preparation
    const page = new URL(path, origin)
    const html = await read(path)
    const form = readEasyCmdDraftForm(html, page, pegolottiConnectorIdForOrigin(origin))
    const document = parseHtml(html)
    const formNode = elements(
      document,
      (node) => node.tagName === 'form' && attribute(node, 'id') === 'passerCommandeForm'
    )[0]!
    for (const name of ['saveCmdBtn', 'awaitCmdBtn', 'validerCmdBtn']) {
      const buttons = elements(
        formNode,
        (node) => node.tagName === 'button' && attribute(node, 'name') === name
      )
      if (
        buttons.length !== 1 ||
        attribute(buttons[0]!, 'formaction') ||
        ![null, 'submit'].includes(attribute(buttons[0]!, 'type'))
      ) {
        throw new SupplierPortalContractError(
          'Les actions de brouillon et d’envoi ne sont pas distinctes.'
        )
      }
    }
    const sources = elements(
      document,
      (node) => node.tagName === 'script' && !attribute(node, 'src')
    ).map(rawText)
    const scripts = describeConnectorPortalScripts(document, page).filter((script) =>
      /\/passerCommande[^/]*\.js$/iu.test(script)
    )
    for (const script of scripts) {
      observation.scriptPages.set(script, path)
      sources.push(await read(script, true))
    }
    assertCurrent()
    if (!hasEasyCmdDraftScriptRoutes(sources, page)) {
      throw new SupplierPortalContractError(
        'Les scripts observés ne qualifient pas les écritures réversibles du brouillon Easy CMD.'
      )
    }
    return {
      accountKey: form.accountKey,
      path,
      source: 'native-observation' as const,
      state: 'verified' as const,
      orderEntry: 'editable-draft' as const,
      form: 'editable-with-separate-submit' as const,
      routes: 'verified' as const,
      scripts,
      finalSubmission: 'separate-not-executed' as const
    }
  }
}
