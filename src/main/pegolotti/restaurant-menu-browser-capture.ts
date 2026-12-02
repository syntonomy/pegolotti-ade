export const uberDeliveryPromptPattern = String.raw`/^(?:saisissez l['’]adresse de livraison|enter (?:your )?delivery address)[.!]?$/iu`
export const uberMenuSectionTitle = '[data-testid="catalog-section-title"]'

export const captureRestaurantMenu = String.raw`((dishName) => {
  const text = (node, limit = 2000) => node?.innerText?.trim().slice(0, limit) || '';
  const first = (node, selectors) => node.querySelector(selectors);
  const pricePattern = /(?:[€£]|\b(?:USD|CAD|EUR|GBP|AED|SGD|HKD)\b)/u;
  const amountPattern = /(?:[€£]\s*\d{1,6}(?:[.,]\d{2})?|\d{1,6}(?:[.,]\d{2})?\s*(?:[€£]|\b(?:USD|CAD|EUR|GBP|AED|SGD|HKD)\b))/u;
  const quickViewCard = 'a[href*="mod=quickView"]';
  const commercialCard = [
    '[data-testid^="store-menu-item"]:not([data-testid$="title"]):not([data-testid$="image"])',
    '[data-testid="menu-item"]', '[data-test-id="menu-item"]',
    'a[href*="/item/"]', quickViewCard, '[itemtype$="/MenuItem"]',
    'article', 'li'
  ].join(',');
  const nameSelector = '[itemprop="name"],h3,h4,[data-testid$="item-title"],[data-testid$="item-name"]';
  const itemIdFromLink = (link) => {
    try {
      const url = new URL(link.href);
      const ctx = url.searchParams.get('modctx');
      if (url.origin !== location.origin || url.pathname !== location.pathname || !ctx) return undefined;
      const id = JSON.parse(ctx.startsWith('%') ? decodeURIComponent(ctx) : ctx).itemUuid;
      return typeof id === 'string' && /^[a-z\d-]{1,70}$/iu.test(id) ? id : undefined;
    } catch { return undefined; }
  };
  const menuItem = (node) => {
    const link = node.matches(quickViewCard) ? node : first(node, quickViewCard);
    const content = text(node);
    const amount = amountPattern.exec(content);
    const name = text(first(node, nameSelector + ',[data-testid="item-thumbnail-label"]'), 240)
      || (link && amount ? content.slice(0, amount.index).trim().split('\n').at(-1)?.slice(0, 240) : '');
    const price = text(first(node, '[itemprop="price"],[data-testid$="price"]'), 100)
      || amount?.[0] || content.split('\n').find((line) => pricePattern.test(line)) || '';
    if (!name || !pricePattern.test(price)) return null;
    const photo = first(node, 'img');
    const linkedId = link && itemIdFromLink(link);
    return {
      name, price,
      id: linkedId || node.getAttribute('data-id') || undefined,
      detailUrl: linkedId ? link.href : undefined,
      description: text(first(node, '[itemprop="description"],[data-testid$="description"],p')),
      image: photo?.currentSrc || photo?.src || undefined
    };
  };
  const main = document.querySelector('main') || document;
  const sectionTitle = ${JSON.stringify(uberMenuSectionTitle)};
  const uberHeadings = [...main.querySelectorAll(sectionTitle)].slice(0, 80);
  const headings = uberHeadings.length ? uberHeadings : [...main.querySelectorAll('h2,h3')].slice(0, 180);
  const categories = [];
  for (const heading of headings) {
    let parent = heading.parentElement;
    for (let level = 0; parent && level < (uberHeadings.length ? 6 : 3); level++, parent = parent.parentElement) {
      if (parent === main) break;
      const groupHeadings = [...parent.querySelectorAll(uberHeadings.length ? sectionTitle : 'h2,h3')]
        .filter((candidate) => !candidate.closest(commercialCard) || uberHeadings.length);
      if (groupHeadings.some((candidate) => candidate !== heading)) break;
      const links = parent.querySelectorAll(quickViewCard);
      const cards = [...(links.length ? links : parent.querySelectorAll(commercialCard))].slice(0, 800);
      if (cards.length === 0) continue;
      const items = [];
      const seen = new Set();
      for (const card of cards) {
        const item = menuItem(card);
        if (!item) continue;
        const signature = item.id || JSON.stringify([item.name, item.price]);
        if (seen.has(signature) || item.name === text(heading, 240)) continue;
        seen.add(signature);
        items.push(item);
      }
      const name = text(heading, 240);
      if (name && items.length) {
        categories.push({name, items});
        break;
      }
    }
  }
  const visible = (node) => node.getClientRects().length > 0 && !node.closest('[aria-hidden="true"],[hidden]');
  const dialogs = [...document.querySelectorAll('[role="dialog"],dialog[open]')].filter(visible);
  const addressPrompt = (node) => /^(?:saisir|saisissez|ajouter|ajoutez|entrer|entrez|renseigner|renseignez|indiquer|indiquez)\s+(?:(?:une|votre|l['’])\s*)?adresse(?:\s+de\s+livraison)?\b|^(?:add|enter|set)\s+(?:a\s+|your\s+)?(?:delivery\s+)?address\b/iu.test(
    text(node, 180) || node.getAttribute('aria-label') || '');
  const deliveryPrompt = [...document.querySelectorAll('header, [role="banner"]')].some((header) =>
    [...header.querySelectorAll('span,p,div,button')].slice(0, 450).some((node) => visible(node) &&
      ${uberDeliveryPromptPattern}.test(text(node, 80))));
  const addressControl = [...document.querySelectorAll('button,[role="button"],h1,h2,h3')].slice(0, 450)
    .some((node) => visible(node) && addressPrompt(node));
  const addressRequired = dialogs.some((dialog) => [...dialog.querySelectorAll('h1,h2,h3,input,button')]
    .some((node) => visible(node) && addressPrompt(node)));
  const detailTitle = 'h1,h2,[data-testid$="item-title"]';
  const dialog = dishName && dialogs.find((node) =>
    [...node.querySelectorAll(detailTitle)].some((title) => visible(title) && text(title, 240) === dishName));
  const detailHeading = dialog && [...dialog.querySelectorAll(detailTitle)]
    .find((title) => text(title, 240) === dishName);
  const detailPhoto = dialog && first(dialog, '[data-testid$="item-image"] img,img[data-testid$="item-image"], img');
  const optionLabel = '[data-testid="customization-option-label"]';
  const uberGroup = '[data-testid^="customization-"]:not([data-testid="customization-option-label"])';
  const optionGroup = (group, controls) => ({
    name: text(first(group, 'legend,h3,h4'), 240) || group.getAttribute('aria-label')
      || text(document.getElementById(group.getAttribute('aria-labelledby')), 240)
      || (group.matches(uberGroup) && text(group.firstElementChild, 240).split('\n')[0]),
    boundsText: text(first(group, '[data-testid$="subtitle"],[data-testid$="requirement"],p'), 240)
      || text(group.matches(uberGroup) ? group.firstElementChild : group, 800).split('\n').slice(1, 4).join('\n'),
    options: controls.slice(0, 100).map((control) => {
      const label = control.closest('label') || control.labels?.[0] || control;
      const lines = text(label, 350).split('\n').filter(Boolean);
      const value = lines.join(' ') || control.getAttribute('aria-label') || '';
      const amount = amountPattern.exec(value);
      return amount
        ? { name: value.slice(0, amount.index).replace(/\s*\+\s*$/, '').trim(), price: amount[0] }
        : { name: value, price: '' };
    })
  });
  const groups = new Map();
  if (dialog) {
    for (const label of [...dialog.querySelectorAll(optionLabel)].filter(visible)) {
      const group = label.closest(uberGroup);
      if (!group || group === dialog) continue;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(label);
    }
    const controlSelector = 'input[type="radio"],input[type="checkbox"],[role="radio"],[role="checkbox"]';
    for (const control of [...dialog.querySelectorAll(controlSelector)].filter((node) =>
      visible(node) || [...(node.labels || [])].some(visible))) {
      if (groups.has(control.closest(uberGroup))) continue;
      let group = control.closest('fieldset,[role="radiogroup"],[role="group"][aria-label],[role="group"][aria-labelledby]');
      if (!group) {
        for (let parent = control.parentElement; parent && parent !== dialog; parent = parent.parentElement) {
          if (first(parent, 'h3,h4')) {
            group = parent;
            break;
          }
        }
      }
      if (!group || group === dialog) continue;
      if (!groups.has(group)) groups.set(group, []);
      const controls = groups.get(group);
      if (!controls.some((existing) => existing.contains(control) || control.contains(existing))) controls.push(control);
    }
  }
  const inGroup = (node) => [...groups.keys()].some((group) => group.contains(node));
  const summaryText = detailHeading && [...dialog.querySelectorAll('div,span')].find((node) => {
    const value = text(node, 400);
    return node.children.length === 0 && visible(node) && value.length > 15 &&
      /[.!?]$/u.test(value) && !pricePattern.test(value) &&
      (detailHeading.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) && !inGroup(node) &&
      (!groups.size || (node.compareDocumentPosition(groups.keys().next().value) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  const detail = detailHeading && !addressRequired && {
    name: text(detailHeading, 240),
    description: text(first(dialog, '[itemprop="description"],[data-testid$="description"]'))
      || text([...dialog.querySelectorAll('p')].find((node) => {
        const value = text(node);
        return value && visible(node) && amountPattern.exec(value)?.[0] !== value
          && !inGroup(node);
      })) || text(summaryText),
    image: detailPhoto?.currentSrc || detailPhoto?.src,
    groups: [...groups].slice(0, 30).map(([group, controls]) => optionGroup(group, controls))
  };
  let jsonLength = 0;
  const json = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 30)
    .map((script) => script.textContent || '')
    .filter((value) => {
      jsonLength += value.length;
      return jsonLength < 2 * 1024 * 1024;
    });
  const accessCheck = /^just a moment/i.test(document.title) || Boolean(document.querySelector('#challenge-running, #challenge-stage'));
  return {name: text(first(main, 'h1'), 240), categories: categories.slice(0, 80), detail, json, accessCheck, addressControl, addressRequired, deliveryPrompt, sectionCount: uberHeadings.length};
})`
