import { setTimeout as delay } from 'node:timers/promises'
import { uberDeliveryPromptPattern } from './restaurant-menu-browser-capture'
import { publicRestaurantAddress } from './restaurant-menu-json-ld'
import {
  capture,
  deliveryContextRequired,
  evaluateMenuPage,
  type MenuWindow
} from './restaurant-menu-window'

const portalAddressStep = String.raw`(step, address) => {
  const visible = (node) => node.getClientRects().length > 0 && !node.closest('[aria-hidden="true"],[hidden]');
  const prompt = ${uberDeliveryPromptPattern};
  const heading = (node) => node.innerText?.trim() || '';
  const input = [...document.querySelectorAll('[role="dialog"] input,dialog[open] input')]
    .find((node) => visible(node) && /^(?:rechercher une adresse|search (?:for )?an address)$/iu.test(node.placeholder));
  if (step === 'open') {
    if (input) return true;
    const label = [...document.querySelectorAll('header span,header p,header div,header button,[role="banner"] [role="button"]')]
      .filter((node) => visible(node) && prompt.test(heading(node))).at(-1);
    if (!label) return false;
    (label.closest('button,[role="button"]') || label).click();
    return true;
  }
  if (!input) return false;
  if (step === 'focus') {
    input.focus();
    input.select();
    return document.activeElement === input;
  }
  const dialog = input.closest('[role="dialog"],dialog[open]');
  const normalize = (value) => value.normalize('NFKD').toLowerCase()
    .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const separator = address.lastIndexOf(',');
  const street = normalize(address.slice(0, separator));
  const locality = normalize(address.slice(separator + 1));
  const matches = [...dialog.querySelectorAll('button,[role="option"]')].filter((node) => {
    if (!visible(node)) return false;
    const value = normalize(heading(node) || node.getAttribute('aria-label') || '');
    return value === street + ' ' + locality || value.startsWith(street + ' ' + locality + ' ');
  });
  if (matches.length !== 1) return false;
  matches[0].click();
  return true;
}`

export async function configureUberDelivery(
  opened: MenuWindow,
  record: Record<string, unknown>,
  deadline: number
): Promise<Record<string, unknown>> {
  const address = publicRestaurantAddress(opened.source, record.json)
  if (!address) {
    throw deliveryContextRequired()
  }
  const step = (action: 'open' | 'focus' | 'select') =>
    evaluateMenuPage<boolean>(
      opened,
      `(${portalAddressStep})(${JSON.stringify(action)}, ${JSON.stringify(address)})`,
      deadline
    )
  async function waitFor(action: 'focus' | 'select'): Promise<void> {
    while (Date.now() + 250 < deadline) {
      if (await step(action)) {
        return
      }
      await delay(250)
    }
    throw deliveryContextRequired()
  }
  if (!(await step('open'))) {
    throw deliveryContextRequired()
  }
  await waitFor('focus')
  await opened.window.webContents.insertText(address)
  await waitFor('select')
  while (Date.now() + 250 < deadline) {
    await delay(250)
    const result = await capture(opened, deadline)
    if (result.deliveryPrompt !== true && result.addressRequired !== true) {
      return result
    }
  }
  throw deliveryContextRequired()
}
