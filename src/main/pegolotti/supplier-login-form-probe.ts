import { z } from 'zod'
import {
  supplierPortalSignOutPath,
  supplierPortalSignOutQuery
} from './supplier-portal-login-observation'

export type SupplierLoginFormState =
  | 'signed_in'
  | 'simple'
  | 'captcha'
  | 'second_factor'
  | 'unknown_form'

export type SupplierLoginFormProbe = {
  state: SupplierLoginFormState
  actionOrigin: string | null
  password: boolean
}

// Shared by the probe and the submission so both act on the very same form.
const locateLoginForm = `
  const visible = (node) => {
    if (typeof node.checkVisibility === 'function') {
      return node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    if (node.closest('[hidden]')) {
      return false;
    }
    const style = getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden';
  };
  const shown = (node) => !(node.tagName === 'INPUT' && node.type === 'hidden') && visible(node);
  const passwords = [...document.querySelectorAll('input[type="password"]')].filter(shown);
  const identifierTypes = new Set(['text', 'email', 'tel']);
  const ignoredTypes = new Set(['hidden', 'checkbox', 'submit', 'button', 'image', 'reset']);
  const signOut = [...document.querySelectorAll('a[href],form[action]')].some((node) => {
    if (!visible(node)) {
      return false;
    }
    try {
      const url = new URL(node.getAttribute(node.tagName === 'FORM' ? 'action' : 'href'), location.href);
      return url.origin === location.origin &&
        (${supplierPortalSignOutPath}.test(url.pathname) || url.searchParams.has(${JSON.stringify(supplierPortalSignOutQuery)}));
    } catch {
      return false;
    }
  });
  const secondFactor = Boolean(document.querySelector('input[autocomplete="one-time-code"]')) ||
    /\\/web\\/login\\/totp(?:\\/|$)/.test(location.pathname);
  const captchaSource = /recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile/i;
  const captcha = Boolean(document.querySelector(
    '.g-recaptcha,.h-captcha,.cf-turnstile,[data-sitekey],input[name*="captcha" i],textarea[name*="captcha" i]'
  )) || [...document.querySelectorAll('iframe[src],script[src]')].some((node) =>
    captchaSource.test(node.getAttribute('src') || '')
  ) || [...document.querySelectorAll('script:not([src])')].some((node) =>
    /grecaptcha|hcaptcha|turnstile\\./i.test(node.textContent || '')
  );
  const forms = [...document.forms].filter((form) =>
    form.method === 'post' && visible(form) && passwords.some((field) => form.contains(field))
  );
  const form = forms.length === 1 && passwords.length === 1 ? forms[0] : null;
  const fields = form ? [...form.elements].filter((field) => field.matches('input,select,textarea') && shown(field)) : [];
  const identifiers = fields.filter((field) => field.tagName === 'INPUT' && identifierTypes.has(field.type));
  const extraRequired = fields.some((field) =>
    field !== passwords[0] && !identifiers.includes(field) && field.required &&
    !(field.tagName === 'INPUT' && ignoredTypes.has(field.type))
  );
  const identifier = form && identifiers.length === 1 && !extraRequired ? identifiers[0] : null;
  let actionOrigin = null;
  try {
    actionOrigin = form ? new URL(form.getAttribute('action') || location.href, location.href).origin : null;
  } catch {
    actionOrigin = null;
  }
`

export const supplierLoginFormProbe = `(() => {
  ${locateLoginForm}
  const state = !passwords.length && signOut ? 'signed_in'
    : secondFactor ? 'second_factor'
    : captcha ? 'captcha'
    : identifier ? 'simple'
    : 'unknown_form';
  return { state, actionOrigin: state === 'simple' ? actionOrigin : null, password: passwords.length > 0 };
})()`

const supplierLoginFormProbeResult = z.object({
  state: z.enum(['signed_in', 'simple', 'captcha', 'second_factor', 'unknown_form']),
  actionOrigin: z.string().nullable(),
  password: z.boolean()
})

export function readSupplierLoginFormProbe(value: unknown): SupplierLoginFormProbe {
  const probe = supplierLoginFormProbeResult.safeParse(value)
  return probe.success ? probe.data : { state: 'unknown_form', actionOrigin: null, password: false }
}

export type SupplierLoginFormFields = {
  documentUrl: string
  actionUrl: string
  enctype: string
  identifierName: string
  passwordName: string
}

// Field names only, never values: the owner's own login window uses them to recognise its sign-in post.
export const supplierLoginFormFieldsProbe = `(() => {
  ${locateLoginForm}
  if (!form || !identifier || !identifier.name || !passwords[0].name) {
    return null;
  }
  let actionUrl = null;
  try {
    actionUrl = new URL(form.getAttribute('action') || location.href, location.href).href;
  } catch {
    return null;
  }
  return {
    documentUrl: location.href,
    actionUrl,
    enctype: form.enctype,
    identifierName: identifier.name,
    passwordName: passwords[0].name
  };
})()`

const supplierLoginFormFieldsResult = z.strictObject({
  documentUrl: z.string().max(4096),
  actionUrl: z.string().max(4096),
  enctype: z.string().max(128),
  identifierName: z.string().min(1).max(256),
  passwordName: z.string().min(1).max(256)
})

export function readSupplierLoginFormFields(value: unknown): SupplierLoginFormFields | null {
  const fields = supplierLoginFormFieldsResult.safeParse(value)
  return fields.success && fields.data.identifierName !== fields.data.passwordName
    ? fields.data
    : null
}

/** Fills and submits the probed form only while it is still the same simple form posting to `expectedOrigin`. */
export function supplierLoginFormSubmission(
  credential: { identifier: string; password: string },
  expectedOrigin: string
): string {
  return `(() => {
  ${locateLoginForm}
  if (secondFactor || captcha || !identifier || actionOrigin !== ${JSON.stringify(expectedOrigin)}) {
    return false;
  }
  const values = ${JSON.stringify({ identifier: credential.identifier, password: credential.password })};
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  for (const [field, value] of [[identifier, values.identifier], [passwords[0], values.password]]) {
    setValue.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  form.requestSubmit();
  return true;
})()`
}
