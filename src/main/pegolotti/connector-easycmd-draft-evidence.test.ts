import { expect, it } from 'vitest'
import {
  createEasyCmdDraftDiscovery,
  hasEasyCmdDraftScriptRoutes
} from './connector-easycmd-draft-evidence'

const origin = 'https://supplier.example.com'
const inline =
  'const url_addArticle = "/Home/addArticleToCommande"; addArticlesToCommandeLigne(url_addArticle, "/Home/PasserCommande");'
const script = `
  function addArticlesToCommandeLigne(url_addArticle, next) {
    $.ajax({type: 'POST', url: url_addArticle});
  }
  function save() { $.ajax({type: 'POST', url: '/Home/PasserCommande', data: '&saveCmdBtn='}); }
  function quantity() { $.ajax({type: 'POST', url: '/Home/ChangeArticleQuantite'}); }
`

it('qualifies only the reversible request routes, including the observed add helper binding', () => {
  const page = new URL('/Home/PasserCommande', origin)
  expect(hasEasyCmdDraftScriptRoutes([inline, script], page)).toBe(true)
  expect(
    hasEasyCmdDraftScriptRoutes([inline, script.replace('saveCmdBtn', 'validerCmdBtn')], page)
  ).toBe(false)
  expect(
    hasEasyCmdDraftScriptRoutes(
      [inline, script.replace('ChangeArticleQuantite', 'ValiderCommande')],
      page
    )
  ).toBe(false)
  expect(hasEasyCmdDraftScriptRoutes([script], page)).toBe(false)
})

it('reads the form and only its observed scripts before exposing a draft qualification', async () => {
  const html = `<input id="clientID" value="123"><form method="post" action="/Home/PasserCommande" id="passerCommandeForm">
    <input name="idCommande" value="0"><input id="idCommande_text" value="CM000000">
    <table class="tableDesArticles"></table><button name="saveCmdBtn" type="submit">Save</button>
    <button name="awaitCmdBtn" type="submit">Wait</button><button name="validerCmdBtn" type="submit">Send</button></form>
    <script>${inline}</script><script src="/Scripts/passerCommande_fonctions.js"></script>`
  let document = html
  const read = async (url: string) => {
    const body = url.endsWith('.js') ? script : document
    const response = new Response(body, {
      headers: { 'content-type': url.endsWith('.js') ? 'text/javascript' : 'text/html' }
    })
    Object.defineProperty(response, 'url', { value: url })
    return response
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture exposes only the HTTP reader and script registry used by draft discovery.
  const observation = { session: { read }, scriptPages: new Map<string, string>() } as Parameters<
    typeof createEasyCmdDraftDiscovery
  >[0]
  const discover = createEasyCmdDraftDiscovery(observation, origin, () => true)
  await expect(discover(() => true)).resolves.toMatchObject({
    path: '/Home/PasserCommande',
    state: 'verified',
    orderEntry: 'editable-draft',
    form: 'editable-with-separate-submit',
    routes: 'verified',
    scripts: ['/Scripts/passerCommande_fonctions.js'],
    finalSubmission: 'separate-not-executed'
  })
  document = html.replace('name="saveCmdBtn"', 'name="validerCmdBtn"')
  await expect(discover(() => true)).rejects.toThrow()
  await expect(discover(() => false)).rejects.toThrow()
})
