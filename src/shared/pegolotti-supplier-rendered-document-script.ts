export const SUPPLIER_RENDERED_DOCUMENT_SCRIPT = `(() => {
  const visible = (node) => node.getClientRects().length > 0 &&
    getComputedStyle(node).visibility !== 'hidden' && getComputedStyle(node).display !== 'none';
  const challenge = [...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]')].some(visible);
  const links = [...document.querySelectorAll('a[href]')].filter(visible).slice(0,128).map(node => ({
    href: (node.getAttribute('href') || '').slice(0,4096),
    label: (node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g,' ').trim().slice(0,300)
  }));
  const root = document.documentElement;
  const copy = root.cloneNode(true);
  const source = [root, ...root.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  for (let index = copies.length - 1; index >= 0; index--) {
    const node = copies[index];
    if (index > 5000 || !visible(source[index]) ||
        /^(SCRIPT|STYLE|TEXTAREA|SELECT|TEMPLATE|NOSCRIPT|IFRAME|OBJECT|EMBED|META|LINK)$/.test(node.tagName) ||
        (node.tagName === 'INPUT' && /^(password|hidden)$/i.test(node.getAttribute('type') || ''))) {
      node.remove(); continue;
    }
    for (const attr of [...node.attributes]) {
      if (/^on/i.test(attr.name)) { node.setAttribute(attr.name, ''); continue; }
      if (!/^(id|class|role|itemprop|href|src|action|method|type|name|title|min|max|step|aria-label|data-(?:method|turbo-method|id-product(?:-attribute)?|product-ids?|sku|reference|category(?:-id)?|testid))$/.test(attr.name)) node.removeAttribute(attr.name);
    }
  }
  const markup = copy.outerHTML;
  return { url: location.href.slice(0, 4096), title: document.title.slice(0, 512), markup: markup.slice(0, 131072), links, challenge, truncated: source.length > 5000 || markup.length > 131072 };
})()`
