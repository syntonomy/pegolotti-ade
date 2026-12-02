// Exact generated Pegolotti GPT POS module excerpt. See SOURCE.json.
const init_inject = () => {}

// vendor/syntonomy/pegolotti-pos/scripts/restaurant-pos/recipe-projection.mjs
init_inject();
function recipeMetrics(s, id35, choices4 = []) {
  const recipe = s.recipes?.find((r) => r.id === id35);
  const metric = recipe?.posMetrics;
  const key7 = [...choices4].sort().join("|");
  const projected = key7 ? metric?.options?.[key7] : metric;
  return { cost: Number.isFinite(projected?.cost) && projected.cost >= 0 ? projected.cost : null };
}
function available(r, day5, service2, channel2) {
  return (r.status || "active") === "active" && (!r.startDate || r.startDate <= day5) && (!r.endDate || r.endDate >= day5) && (!service2 || !r.services?.length || r.services.includes(service2)) && (!channel2 || !r.channels?.length || r.channels.includes(channel2));
}

// vendor/syntonomy/pegolotti-pos/scripts/restaurant-pos/pos-core.mjs
var METHODS = {
  card: "Carte bancaire",
  cash: "Esp\xE8ces",
  voucher: "Titres restaurant",
  platform: "Plateforme",
  transfer: "Virement"
};
var CHANNELS = ["Sur place", "\xC0 emporter", "Livraison"];
var MAX_TICKETS = 1200;
var sum3 = (xs, f = (x) => x) => xs.reduce((n, x) => n + f(x), 0);
var euros = (n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format((n || 0) / 100);
var dayNow = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(/* @__PURE__ */ new Date());
function localTime(d, h = 12, m = 0) {
  const name = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Paris",
    timeZoneName: "shortOffset"
  }).formatToParts(/* @__PURE__ */ new Date(d + "T12:00Z")).find((x) => x.type === "timeZoneName").value;
  const offset = Number(name.replace("GMT", ""));
  return d + "T" + String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + ":00" + (offset < 0 ? "-" : "+") + String(Math.abs(offset)).padStart(2, "0") + ":00";
}
var days2 = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
function invalid11(message2) {
  const e = Error(message2);
  e.name = "PosValidationError";
  throw e;
}
var canonical24 = (x) => JSON.stringify(x, function(k, v) {
  return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v;
});
var int3 = (x, label2, min = 0, max = 1e8) => {
  if (!Number.isSafeInteger(x) || x < min || x > max) invalid11(label2 + " invalide.");
  return x;
};
var str4 = (x, label2, max = 160) => {
  if (typeof x !== "string" || !x.trim() || x.length > max)
    invalid11(label2 + " requis (maximum " + max + " caract\xE8res).");
  return x.trim();
};
var date13 = (x) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x || "") || !Number.isFinite(Date.parse(x + "T12:00Z")) || (/* @__PURE__ */ new Date(x + "T12:00Z")).toISOString().slice(0, 10) !== x)
    invalid11("Date invalide.");
  return x;
};
function normalizePos(s) {
  s.pos ??= {
    schema: 1,
    environment: "sandbox",
    currency: "EUR",
    timezone: "Europe/Paris",
    connection: { provider: "simulateur", status: "not_started", lastSync: null },
    mappings: [],
    tickets: [],
    payments: [],
    refunds: [],
    sessions: [],
    movements: [],
    settlements: [],
    imports: [],
    journal: []
  };
  return s.pos;
}
function checked(s) {
  const p = normalizePos(s);
  if (p.schema !== 1 || p.environment !== "sandbox" || p.connection?.provider !== "simulateur")
    invalid11("Version de caisse incompatible. Rechargez la page.");
  return p;
}
function sellingFacts(r) {
  const missing2 = [];
  if (!r?.id || !r?.name || r.kind === "preparation") missing2.push("identity");
  if (!Number.isFinite(r?.taxRate) || r.taxRate < 0 || r.taxRate > 100) missing2.push("taxRate");
  if (!(Number.isFinite(r?.priceTTC) && r.priceTTC >= 0) && !(Number.isFinite(r?.price) && r.price >= 0)) missing2.push("price");
  if (r?.version == null && r?.sourceRevision == null) missing2.push("revision");
  return { complete: missing2.length === 0, missing: missing2 };
}
var sellable = (s) => (s.recipes || []).filter(
  (r) => r.kind !== "preparation" && !["draft", "archived"].includes(r.status) && sellingFacts(r).complete
);
function totals3(lines) {
  return {
    gross: sum3(lines, (l) => l.quantity * l.unit),
    discount: sum3(lines, (l) => l.discount),
    ttc: sum3(lines, (l) => l.ttc),
    ht: sum3(lines, (l) => l.ht),
    tax: sum3(lines, (l) => l.tax)
  };
}
function lineSnapshot(s, recipe, quantity2 = 1, { discount = 0, options: options2 = [], unit: unit6 = null } = {}) {
  const r = s.recipes.find((r2) => r2.id === recipe);
  if (!r || r.kind === "preparation") invalid11("Article de carte inconnu.");
  if (!sellingFacts(r).complete) invalid11("Article incomplet : identit\xE9, r\xE9vision, prix et TVA document\xE9s requis.");
  int3(quantity2, "Quantit\xE9", 1, 1e3);
  if (!Array.isArray(options2) || new Set(options2).size !== options2.length || options2.some((id35) => !r.options?.some((o) => o.id === id35)))
    invalid11("Suppl\xE9ments inconnus.");
  const extras = (r.options || []).filter((o) => options2.includes(o.id)).map((o) => {
    if (!Number.isFinite(o.price) || o.price < 0) invalid11("Prix de suppl\xE9ment inconnu.");
    return { id: o.id, name: o.name, unit: Math.round(o.price * 100) };
  });
  const price2 = unit6 ?? Math.round((r.priceTTC ?? r.price * (1 + r.taxRate / 100)) * 100) + sum3(extras, (x) => x.unit);
  int3(price2, "Prix");
  int3(discount, "Remise", 0, price2 * quantity2);
  const rate2 = Math.round(r.taxRate * 100);
  int3(rate2, "TVA", 0, 1e4);
  const ttc = quantity2 * price2 - discount, ht = Math.round(ttc * 1e4 / (1e4 + rate2));
  let cost2 = null;
  try {
    const m = recipeMetrics(s, r.id, options2);
    cost2 = m.cost == null ? null : Math.round(m.cost * 100);
  } catch {
  }
  return {
    id: "line-" + recipe,
    externalArticle: "sim:" + recipe,
    recipe: r.id,
    recipeVersion: r.version ?? r.sourceRevision,
    recipeRef: r.sourceRef || { moduleId: "recipes", id: r.id },
    recipeProvenance: r.provenance || null,
    name: r.name,
    category: r.category || "Autres",
    quantity: quantity2,
    unit: price2,
    discount,
    ttc,
    ht,
    tax: ttc - ht,
    rate: rate2,
    options: extras,
    cost: cost2
  };
}
function allocateCents(total, weights) {
  int3(total, "Total \xE0 r\xE9partir");
  if (!weights.length || weights.some((x) => !Number.isFinite(x) || x < 0))
    invalid11("R\xE9partition invalide.");
  const den = sum3(weights) || weights.length, exact4 = weights.map((x) => total * (sum3(weights) ? x : 1) / den), out = exact4.map(Math.floor);
  let rest = total - sum3(out);
  const order = exact4.map((x, i) => ({ i, f: x - out[i] })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let i = 0; i < rest; i++) out[order[i].i]++;
  return out;
}
function formulaSnapshot(s, id35, selections, quantity2 = 1) {
  const m = s.menus?.find((m2) => m2.id === id35);
  if (!m) invalid11("Formule inconnue.");
  if (!m.name || !Number.isFinite(m.priceTTC) || m.priceTTC < 0)
    invalid11("Identit\xE9 ou prix de formule incomplet.");
  int3(quantity2, "Quantit\xE9 de formules", 1, 1e3);
  const chosen = m.courses.flatMap((c, i) => {
    const ids3 = selections[i] || [];
    if (ids3.length !== c.count || new Set(ids3).size !== ids3.length || ids3.some((id36) => !c.options.some((o) => o.recipe === id36)))
      invalid11("Choix de formule invalides.");
    return ids3.map((id36) => c.options.find((o) => o.recipe === id36));
  });
  if (chosen.some((o) => !Number.isFinite(o.supplement) || o.supplement < 0))
    invalid11("Prix de suppl\xE9ment de formule inconnu.");
  const lines = chosen.map((o) => lineSnapshot(s, o.recipe, quantity2));
  const base4 = Math.round(m.priceTTC * 100), supplement = sum3(chosen, (o) => Math.round(o.supplement * 100)), total = (base4 + supplement) * quantity2, amounts = allocateCents(
    total,
    lines.map((l) => l.ttc)
  );
  lines.forEach((l, i) => {
    l.listUnit = l.unit;
    l.ttc = amounts[i];
    l.unit = Math.ceil(l.ttc / quantity2);
    l.discount = l.unit * quantity2 - l.ttc;
    l.ht = Math.round(l.ttc * 1e4 / (1e4 + l.rate));
    l.tax = l.ttc - l.ht;
    l.formula = {
      id: m.id,
      name: m.name,
      quantity: quantity2,
      unit: base4,
      supplement,
      ref: m.sourceRef || { moduleId: "recipes", id: m.id },
      revision: m.version ?? m.sourceRevision ?? null,
      provenance: m.provenance || null
    };
  });
  return lines;
}
function ticketBalance(pos, t) {
  return t.status === "void" ? 0 : Math.max(
    0,
    t.ttc - sum3(
      pos.payments.filter((p) => p.ticket === t.id),
      (p) => p.amount
    )
  );
}
function refundedQuantity(pos, ticket2, line3) {
  return sum3(
    pos.refunds.filter((r) => r.ticket === ticket2).flatMap((r) => r.lines),
    (l) => l.line === line3 ? l.quantity : 0
  );
}
function expectedCash(pos, session) {
  return session.opening + sum3(
    pos.payments.filter((p) => p.session === session.id && p.method === "cash"),
    (p) => p.amount + p.tip
  ) - sum3(
    pos.refunds.filter((r) => r.session === session.id),
    (r) => sum3(
      r.allocations.filter((a) => a.method === "cash"),
      (a) => a.amount
    )
  ) + sum3(
    pos.movements.filter((m) => m.session === session.id),
    (m) => m.amount
  );
}
function journal(p, cmd, label2, at) {
  p.journal.unshift({
    id: cmd.id,
    at,
    actor: cmd.actor || "Compte du restaurant",
    action: cmd.type,
    label: label2
  });
}
function sessionFor(p, d) {
  let se = p.sessions.find((s) => s.day === d && s.status === "open");
  if (!se) {
    se = {
      id: "session:" + d + ":" + p.sessions.filter((s) => s.day === d).length,
      day: d,
      terminal: "Caisse principale",
      status: "open",
      opening: 0,
      openedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    p.sessions.push(se);
  }
  return se;
}
function status(p, t) {
  if (t.status === "void") return;
  t.status = ticketBalance(p, t) === 0 ? "paid" : p.payments.some((x) => x.ticket === t.id) ? "partial" : "open";
}
function ticket(s, d, i, seed = "history") {
  const p = checked(s), channel2 = CHANNELS[i % 3], service2 = i % 2 ? "D\xEEner" : "D\xE9jeuner", rs = sellable(s).filter((r) => available(r, d, service2, channel2));
  if (!rs.length) return null;
  const id35 = "sim:" + d + ":" + seed + ":" + i;
  let lines = Array.from({ length: 2 + i % 3 }, (_, j) => {
    const r = rs[(i * 7 + j * 3) % rs.length];
    const q = 1 + (i + j) % 2;
    const l = lineSnapshot(s, r.id, q, {
      options: (r.options || []).filter((o) => o.default).map((o) => o.id)
    });
    l.id = id35 + ":" + j;
    if ((i + j) % 17 === 0) {
      l.discount = Math.round(l.ttc * 0.1);
      l.ttc -= l.discount;
      l.ht = Math.round(l.ttc * 1e4 / (1e4 + l.rate));
      l.tax = l.ttc - l.ht;
    }
    return l;
  });
  const formula = (s.menus || []).find(
    (m) => m.status === "active" && available(m, d, service2, channel2) && m.courses.every((c) => c.options.length >= c.count)
  );
  if (formula && i % 6 === 0) {
    try {
      lines = formulaSnapshot(
        s,
        formula.id,
        formula.courses.map((c) => c.options.slice(0, c.count).map((o) => o.recipe)),
        1 + i % 2
      ).map((l, j) => ({ ...l, id: id35 + ":" + j }));
    } catch {
    }
  }
  const hour = service2 === "D\xE9jeuner" ? 12 + i % 3 : 19 + i % 4;
  return {
    id: id35,
    externalId: id35,
    number: "SIM-" + d.replaceAll("-", "") + "-" + String(i + 1).padStart(3, "0") + (seed === "live" ? "-L" : ""),
    date: d,
    occurredAt: localTime(d, hour, i * 7 % 60),
    service: service2,
    channel: channel2,
    table: channel2 === "Sur place" ? "T" + (1 + i % 12) : "",
    operator: ["Camille", "Alex", "Samir"][i % 3],
    covers: 1 + i % 4,
    lines,
    ...totals3(lines),
    status: "open",
    source: "simulateur",
    environment: "sandbox",
    provenance: { fictional: true, source: "Restaurant 3D seedPos/ticket", sourceCommit: "4e30603435d6c3a32caa54671fbd4c5dfea57b79" }
  };
}
function receivePayment(p, t, { id: id35, amount: amount9, method: method2, tip = 0, date: d, session, at }) {
  if (!METHODS[method2]) invalid11("Moyen de paiement inconnu.");
  int3(amount9, "Montant", 1, ticketBalance(p, t));
  int3(tip, "Pourboire", 0, 1e5);
  p.payments.push({
    id: id35,
    ticket: t.id,
    amount: amount9,
    tip,
    method: method2,
    date: d,
    session: session.id,
    at,
    reference: id35
  });
  status(p, t);
}
function refreshSettlements(p, day5) {
  const grouped = /* @__PURE__ */ new Map();
  for (const pay of p.payments.filter((x) => x.method !== "cash")) {
    const key7 = pay.date + ":" + pay.method, entry = grouped.get(key7) || {
      date: pay.date,
      method: pay.method,
      payments: [],
      gross: 0
    };
    entry.payments.push(pay.id);
    entry.gross += pay.amount + pay.tip;
    grouped.set(key7, entry);
  }
  for (const [key7, x] of grouped) {
    const matched = p.settlements.filter((s) => s.baseId === key7 && s.status === "matched");
    const matchedPayments = new Set(matched.flatMap((s) => s.payments));
    x.payments = x.payments.filter((id35) => !matchedPayments.has(id35));
    x.gross = sum3(
      p.payments.filter((a) => x.payments.includes(a.id)),
      (a) => a.amount + a.tip
    );
    const matchedRefunds = new Set(matched.flatMap((s) => s.refundIds || []));
    const adjustmentRefunds = p.refunds.filter(
      (r) => r.allocations.some((a) => matchedPayments.has(a.payment)) && !matchedRefunds.has(r.id)
    );
    if (!x.payments.length && !adjustmentRefunds.length) continue;
    const settlementId = key7 + ":" + matched.length;
    const old = p.settlements.find((s) => s.id === settlementId);
    const refunds = sum3(
      p.refunds,
      (r) => sum3(
        r.allocations.filter((a) => x.payments.includes(a.payment)),
        (a) => a.amount
      )
    ) + sum3(
      adjustmentRefunds,
      (r) => sum3(
        r.allocations.filter((a) => matchedPayments.has(a.payment)),
        (a) => a.amount
      )
    ), fee = Math.round(
      Math.max(0, x.gross - refunds) * (x.method === "platform" ? 0.18 : x.method === "voucher" ? 0.025 : x.method === "card" ? 9e-3 : 0)
    ), expected2 = x.gross - refunds - fee;
    const row = {
      id: settlementId,
      baseId: key7,
      ...x,
      refundIds: p.refunds.filter((r) => r.allocations.some((a) => x.payments.includes(a.payment))).map((r) => r.id).concat(adjustmentRefunds.map((r) => r.id)),
      refunds,
      fee,
      expected: expected2,
      due: days2(x.date, x.method === "platform" ? 7 : 2),
      status: "pending"
    };
    if (old) Object.assign(old, row);
    else p.settlements.push(row);
  }
}

// vendor/syntonomy/pegolotti-pos/scripts/restaurant-pos/pos-commands.mjs
init_inject();

// vendor/syntonomy/pegolotti-pos/scripts/restaurant-pos/pos-import.mjs
init_inject();
function normalizeImported(s, raw3) {
  const p = checked(s), externalId = str4(raw3.externalId, "Identifiant externe", 100), d = date13(raw3.date);
  if (d > dayNow()) invalid11("Date de vente future.");
  const id35 = "import:" + externalId, channel2 = raw3.channel || "Sur place";
  if (!CHANNELS.includes(channel2)) invalid11("Canal inconnu.");
  if (!Array.isArray(raw3.lines) || !raw3.lines.length || raw3.lines.length > 80)
    invalid11("Lignes de ticket invalides.");
  const lines = raw3.lines.map((l, i) => {
    const externalArticle = str4(l.externalArticle, "R\xE9f\xE9rence article", 120), map3 = p.mappings.find((m) => m.externalArticle === externalArticle), recipe = l.recipe || map3?.recipe || null;
    int3(l.quantity, "Quantit\xE9", 1, 1e3);
    int3(l.unit, "Prix");
    int3(l.discount ?? 0, "Remise", 0, l.unit * l.quantity);
    int3(l.rate, "TVA", 0, 1e4);
    if (recipe && !s.recipes.some((r) => r.id === recipe && r.kind !== "preparation"))
      invalid11("Article rattach\xE9 inconnu.");
    const ttc = l.quantity * l.unit - (l.discount || 0), ht = Math.round(ttc * 1e4 / (1e4 + l.rate));
    return {
      id: id35 + ":" + i,
      externalArticle,
      recipe,
      recipeVersion: recipe ? s.recipes.find((r) => r.id === recipe).version ?? s.recipes.find((r) => r.id === recipe).sourceRevision ?? null : null,
      recipeRef: recipe ? { moduleId: "recipes", id: recipe } : null,
      name: str4(l.name, "Nom article"),
      category: s.recipes.find((r) => r.id === recipe)?.category || "Non rattach\xE9",
      quantity: l.quantity,
      unit: l.unit,
      discount: l.discount || 0,
      rate: l.rate,
      ttc,
      ht,
      tax: ttc - ht,
      cost: null,
      options: []
    };
  });
  const t = {
    id: id35,
    externalId,
    number: str4(raw3.number || externalId, "Num\xE9ro"),
    date: d,
    occurredAt: raw3.occurredAt || localTime(d),
    channel: channel2,
    service: raw3.service || "D\xE9jeuner",
    operator: str4(raw3.operator || "Import", "Op\xE9rateur"),
    table: String(raw3.table || "").slice(0, 40),
    covers: int3(raw3.covers ?? 1, "Couverts", 0, 1e3),
    lines,
    ...totals3(lines),
    status: "open",
    source: "import-json",
    environment: "sandbox"
  };
  if (!Number.isFinite(Date.parse(t.occurredAt)) || t.occurredAt.slice(0, 10) !== d || !["D\xE9jeuner", "D\xEEner", "Petit-d\xE9jeuner"].includes(t.service))
    invalid11("Horodatage ou service invalide.");
  if (!Array.isArray(raw3.payments) || raw3.payments.length > 20) invalid11("Paiements invalides.");
  const payments = raw3.payments.map((x, i) => {
    if (!METHODS[x.method]) invalid11("Moyen de paiement inconnu.");
    return {
      id: id35 + ":p" + i,
      ticket: id35,
      amount: int3(x.amount, "Paiement", 1),
      tip: int3(x.tip ?? 0, "Pourboire", 0, 1e5),
      method: x.method,
      date: d,
      at: t.occurredAt,
      reference: id35 + ":p" + i
    };
  });
  if (sum3(payments, (x) => x.amount) > t.ttc) invalid11("Paiements sup\xE9rieurs au ticket.");
  return { ticket: t, payments, fingerprint: canonical24(raw3) };
}
function importTemplate(s) {
  const r = sellable(s)[0];
  return {
    version: 1,
    environment: "sandbox",
    id: "lot-exemple-001",
    tickets: [
      {
        externalId: "exemple-ticket-001",
        date: dayNow(),
        number: "EXEMPLE-001",
        channel: "Sur place",
        service: "D\xE9jeuner",
        covers: 1,
        lines: [
          {
            externalArticle: r ? "sim:" + r.id : "article-externe",
            name: r?.name || "Plat \xE0 rattacher",
            quantity: 1,
            unit: r ? Math.round((r.priceTTC ?? r.price * (1 + r.taxRate / 100)) * 100) : 1500,
            discount: 0,
            // The fallback is an explicitly fictional import example, not a Recipes fact.
            rate: Math.round((r ? r.taxRate : 10) * 100)
          }
        ],
        payments: []
      }
    ],
    provenance: { fictional: true, source: "Restaurant 3D importTemplate", sourceCommit: "4e30603435d6c3a32caa54671fbd4c5dfea57b79" }
  };
}
function csv(rows4) {
  return "\uFEFF" + rows4.map(
    (row) => row.map((x) => {
      const text30 = String(x ?? "");
      const value = Number.isFinite(x) ? text30 : text30.replace(/^[=+@\-]/, "'$&");
      return '"' + value.replaceAll('"', '""') + '"';
    }).join(";")
  ).join("\r\n");
}

// vendor/syntonomy/pegolotti-pos/scripts/restaurant-pos/pos-commands.mjs
function seedPos(s, end = dayNow()) {
  const p = checked(s);
  if (p.connection.lastSync) return { inserted: 0 };
  if (!sellable(s).length)
    invalid11("Ajoutez des plats \xE0 la carte avant de cr\xE9er des ventes fictives.");
  date13(end);
  let inserted = 0;
  p.mappings = sellable(s).map((r) => ({
    externalArticle: "sim:" + r.id,
    label: r.name,
    recipe: r.id
  }));
  for (let k = 29; k >= 0; k--) {
    const d = days2(end, -k), se = sessionFor(p, d);
    se.opening = 2e4;
    const n = 10 + (/* @__PURE__ */ new Date(d + "T12:00Z")).getUTCDay() % 4 * 2;
    for (let i = 0; i < n; i++) {
      const t = ticket(s, d, i);
      if (!t) continue;
      t.session = se.id;
      p.tickets.push(t);
      inserted++;
      if (i === (k === 0 ? n - 3 : n - 1) && k % 9 === 0) {
        t.status = "void";
        t.voidReason = "Erreur de saisie \xB7 exemple";
        continue;
      }
      const amount9 = k === 0 && i >= n - 2 ? Math.round(t.ttc * 0.4) : t.ttc, method2 = t.channel === "Livraison" ? "platform" : i % 5 === 0 ? "voucher" : i % 3 === 0 ? "cash" : "card";
      if (i % 7 === 0 && amount9 > 1) {
        const half = Math.floor(amount9 / 2);
        receivePayment(p, t, {
          id: t.id + ":p1",
          amount: half,
          method: "cash",
          date: d,
          session: se,
          at: t.occurredAt
        });
        receivePayment(p, t, {
          id: t.id + ":p2",
          amount: amount9 - half,
          method: "card",
          tip: 100,
          date: d,
          session: se,
          at: t.occurredAt
        });
      } else
        receivePayment(p, t, {
          id: t.id + ":p",
          amount: amount9,
          method: method2,
          tip: method2 === "card" && i % 4 === 0 ? 200 : 0,
          date: d,
          session: se,
          at: t.occurredAt
        });
    }
    if (k > 0) {
      se.status = "closed";
      se.expected = expectedCash(p, se);
      se.counted = se.expected + (k % 11 === 0 ? -200 : 0);
      se.variance = se.counted - se.expected;
      se.reason = se.variance ? "\xC9cart de comptage fictif" : "";
      se.closedAt = localTime(d, 23, 50);
    }
  }
  p.connection = { ...p.connection, status: "simulated", lastSync: (/* @__PURE__ */ new Date()).toISOString() };
  p.imports.push({
    id: "seed:" + end,
    at: p.connection.lastSync,
    inserted,
    duplicates: 0,
    source: "simulateur",
    provenance: { fictional: true, source: "Restaurant 3D seedPos", sourceCommit: "4e30603435d6c3a32caa54671fbd4c5dfea57b79" }
  });
  refreshSettlements(p, end);
  const sample = p.tickets.find(
    (t) => t.date === end && t.status === "paid" && t.lines[0]?.ttc > 0
  );
  if (sample)
    applyPosCommand(s, {
      id: "seed-refund:" + end,
      type: "pos-refund",
      payload: {
        ticket: sample.id,
        lines: [{ line: sample.lines[0].id, quantity: 1 }],
        reason: "Plat retourn\xE9 \xB7 exemple"
      },
      actor: "Simulateur"
    });
  return { inserted };
}
function applyPosCommand(s, cmd) {
  if (!cmd.type.startsWith("pos-")) return null;
  const p = checked(s), v = cmd.payload || {}, now = (/* @__PURE__ */ new Date()).toISOString(), d = dayNow();
  let label2 = "";
  if (cmd.type === "pos-seed") {
    const r = seedPos(s, d);
    label2 = r.inserted + " tickets fictifs charg\xE9s depuis la carte.";
  } else if (cmd.type === "pos-simulate") {
    if (p.tickets.length >= MAX_TICKETS)
      invalid11("Limite de simulation atteinte : exportez les donn\xE9es.");
    const t = ticket(
      s,
      d,
      p.tickets.filter((t2) => t2.date === d && t2.id.includes(":live:")).length,
      "live"
    );
    if (!t) invalid11("Aucun plat disponible pour ce service.");
    const se = sessionFor(p, d);
    t.session = se.id;
    p.tickets.push(t);
    receivePayment(p, t, {
      id: t.id + ":p",
      amount: t.ttc,
      method: "card",
      date: d,
      session: se,
      at: now
    });
    p.connection.lastSync = now;
    label2 = "Ticket fictif re\xE7u : " + t.number;
    refreshSettlements(p, d);
  } else if (cmd.type === "pos-pay") {
    const t = p.tickets.find((t2) => t2.id === v.ticket);
    if (!t || t.status === "void") invalid11("Ticket inconnu ou annul\xE9.");
    const se = sessionFor(p, d);
    receivePayment(p, t, {
      id: cmd.id,
      ticket: t.id,
      amount: v.amount,
      method: v.method,
      tip: v.tip || 0,
      date: d,
      session: se,
      at: now
    });
    label2 = "Encaissement : " + t.number;
    refreshSettlements(p, d);
  } else if (cmd.type === "pos-void") {
    const t = p.tickets.find((t2) => t2.id === v.ticket);
    if (!t || t.status === "void" || p.payments.some((x) => x.ticket === t.id))
      invalid11("Annulation requiert un ticket sans paiement. Utilisez le remboursement.");
    if (p.sessions.find((x) => x.id === t.session)?.status === "closed")
      invalid11("La session est cl\xF4tur\xE9e.");
    t.status = "void";
    t.voidReason = str4(v.reason, "Motif");
    label2 = "Ticket annul\xE9 : " + t.number + " \xB7 " + t.voidReason;
  } else if (cmd.type === "pos-refund") {
    const t = p.tickets.find((t2) => t2.id === v.ticket);
    if (!t || t.status === "void") invalid11("Ticket inconnu ou annul\xE9.");
    const reason = str4(v.reason, "Motif");
    if (!Array.isArray(v.lines) || !v.lines.length || new Set(v.lines.map((l) => l.line)).size !== v.lines.length)
      invalid11("Lignes de remboursement invalides.");
    const lines = v.lines.map((x) => {
      const l = t.lines.find((l2) => l2.id === x.line);
      if (!l) invalid11("Ligne inconnue.");
      const prior = refundedQuantity(p, t.id, l.id);
      int3(x.quantity, "Quantit\xE9 \xE0 rembourser", 1, l.quantity - prior);
      const part = (key7) => Math.round(l[key7] * (prior + x.quantity) / l.quantity) - Math.round(l[key7] * prior / l.quantity), ttc = part("ttc"), ht = part("ht");
      return {
        line: l.id,
        recipe: l.recipe,
        externalArticle: l.externalArticle,
        quantity: x.quantity,
        ttc,
        ht,
        tax: ttc - ht,
        rate: l.rate
      };
    });
    const amount9 = sum3(lines, (l) => l.ttc), paid = sum3(
      p.payments.filter((x) => x.ticket === t.id),
      (x) => x.amount
    ) - sum3(
      p.refunds.filter((x) => x.ticket === t.id),
      (x) => x.amount
    );
    if (amount9 <= 0 || amount9 > paid)
      invalid11("Remboursement sup\xE9rieur au montant encore remboursable.");
    let remaining = amount9;
    const allocations = [];
    for (const payment2 of p.payments.filter((x) => x.ticket === t.id)) {
      const refunded = sum3(
        p.refunds.flatMap((r) => r.allocations).filter((a) => a.payment === payment2.id),
        (a) => a.amount
      ), n = Math.min(remaining, payment2.amount - refunded);
      if (n > 0) {
        allocations.push({ payment: payment2.id, method: payment2.method, amount: n });
        remaining -= n;
      }
    }
    const se = sessionFor(p, d);
    p.refunds.push({
      id: cmd.id,
      ticket: t.id,
      date: d,
      at: now,
      session: se.id,
      reason,
      lines,
      amount: amount9,
      allocations,
      actor: cmd.actor || "Compte du restaurant"
    });
    label2 = "Remboursement : " + t.number + " \xB7 " + euros(amount9);
    refreshSettlements(p, d);
  } else if (cmd.type === "pos-cash") {
    const se = p.sessions.find((x) => x.id === v.session);
    if (!se || se.status !== "open") invalid11("Session inconnue ou cl\xF4tur\xE9e.");
    int3(v.amount, "Mouvement", -1e7, 1e7);
    if (!v.amount) invalid11("Montant requis.");
    const reason = str4(v.reason, "Motif");
    if (expectedCash(p, se) + v.amount < 0) invalid11("Esp\xE8ces insuffisantes.");
    p.movements.push({
      id: cmd.id,
      session: se.id,
      date: d,
      at: now,
      amount: v.amount,
      reason,
      actor: cmd.actor || "Compte du restaurant"
    });
    label2 = "Mouvement esp\xE8ces : " + euros(v.amount) + " \xB7 " + reason;
  } else if (cmd.type === "pos-close") {
    const se = p.sessions.find((x) => x.id === v.session);
    if (!se || se.status !== "open") invalid11("Session inconnue ou d\xE9j\xE0 cl\xF4tur\xE9e.");
    const counted = int3(v.counted, "Comptage"), expected2 = expectedCash(p, se), variance = counted - expected2;
    if (variance) str4(v.reason, "Motif de l\u2019\xE9cart");
    if (p.tickets.some((t) => t.session === se.id && ticketBalance(p, t) > 0))
      invalid11("Des tickets restent \xE0 encaisser dans cette session.");
    Object.assign(se, {
      status: "closed",
      expected: expected2,
      counted,
      variance,
      reason: String(v.reason || "").slice(0, 160),
      closedAt: now,
      actor: cmd.actor || "Compte du restaurant"
    });
    label2 = "Cl\xF4ture : " + se.day + " \xB7 \xE9cart " + euros(variance);
  } else if (cmd.type === "pos-settle") {
    const x = p.settlements.find((x2) => x2.id === v.id);
    if (!x || x.status === "matched") invalid11("Reversement inconnu ou d\xE9j\xE0 rapproch\xE9.");
    const received = int3(v.received, "Montant re\xE7u", -1e8);
    if (received !== x.expected) str4(v.reason, "Motif de l\u2019\xE9cart");
    Object.assign(x, {
      status: "matched",
      received,
      variance: received - x.expected,
      reference: str4(v.reference, "R\xE9f\xE9rence bancaire"),
      reason: String(v.reason || "").slice(0, 160),
      matchedAt: now
    });
    label2 = "Reversement rapproch\xE9 : " + x.id;
  } else if (cmd.type === "pos-map") {
    const externalArticle = str4(v.externalArticle, "R\xE9f\xE9rence article", 120);
    if (!s.recipes.some((r) => r.id === v.recipe && r.kind !== "preparation"))
      invalid11("Plat inconnu.");
    const old = p.mappings.find((x) => x.externalArticle === externalArticle), next = {
      externalArticle,
      recipe: v.recipe,
      label: s.recipes.find((r) => r.id === v.recipe).name
    };
    if (old) Object.assign(old, next);
    else p.mappings.push(next);
    for (const t of p.tickets)
      for (const l of t.lines)
        if (l.externalArticle === externalArticle && !l.recipe) l.recipe = v.recipe;
    label2 = "Correspondance article enregistr\xE9e.";
  } else if (cmd.type === "pos-import") {
    if (v.version !== 1 || v.environment !== "sandbox" || !Array.isArray(v.tickets) || !v.tickets.length || v.tickets.length > 100)
      invalid11("Lot de simulation invalide (1 \xE0 100 tickets, version 1).");
    const batchId = str4(v.id, "Identifiant de lot", 100), fingerprint6 = canonical24(v);
    const old = p.imports.find((x) => x.id === batchId);
    if (old) {
      if (old.fingerprint !== fingerprint6)
        invalid11("Cet identifiant de lot contient des donn\xE9es diff\xE9rentes.");
      return "Lot d\xE9j\xE0 re\xE7u.";
    }
    const incoming = v.tickets.map((t) => normalizeImported(s, t));
    if (new Set(incoming.map((x) => x.ticket.id)).size !== incoming.length)
      invalid11("Identifiants de tickets en double dans le lot.");
    let inserted = 0, duplicates = 0;
    for (const x of incoming) {
      const old2 = p.tickets.find((t) => t.id === x.ticket.id);
      if (old2) {
        if (old2.fingerprint !== x.fingerprint)
          invalid11("Le ticket " + old2.number + " existe avec un contenu diff\xE9rent.");
        duplicates++;
        continue;
      }
      if (p.tickets.length >= MAX_TICKETS) invalid11("Limite de simulation atteinte.");
      const se = sessionFor(p, x.ticket.date);
      x.ticket.session = se.id;
      x.ticket.fingerprint = x.fingerprint;
      p.tickets.push(x.ticket);
      for (const pay of x.payments) p.payments.push({ ...pay, session: se.id });
      status(p, x.ticket);
      inserted++;
    }
    p.imports.push({
      id: batchId,
      fingerprint: fingerprint6,
      inserted,
      duplicates,
      at: now,
      source: "import-json"
    });
    p.connection.lastSync = now;
    label2 = inserted + " tickets import\xE9s, " + duplicates + " doublons ignor\xE9s.";
    refreshSettlements(p, d);
  } else invalid11("Commande de caisse inconnue.");
  if (new TextEncoder().encode(JSON.stringify(p)).length > 14e5)
    invalid11("Limite de volume de simulation atteinte. Exportez vos donn\xE9es avant de poursuivre.");
  journal(p, cmd, label2, now);
  return label2;
}

// vendor/syntonomy/pegolotti-pos/scripts/restaurant-pos/pos-report.mjs
init_inject();
var parisHour = (at) => new Intl.DateTimeFormat("fr", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  hourCycle: "h23"
}).formatToParts(new Date(at)).find((part) => part.type === "hour").value;
function report2(s, { from = dayNow(), to = from, channel: channel2 = "", service: service2 = "", query = "" } = {}) {
  const p = normalizePos(s);
  date13(from);
  date13(to);
  if (from > to) invalid11("P\xE9riode invalide.");
  const selected3 = p.tickets.filter(
    (t) => t.date >= from && t.date <= to && (!channel2 || t.channel === channel2) && (!service2 || t.service === service2)
  ), ts = selected3.filter((t) => t.status !== "void"), ids3 = new Set(ts.map((t) => t.id));
  const refunds = p.refunds.filter(
    (r) => r.date >= from && r.date <= to && (!channel2 || p.tickets.find((t) => t.id === r.ticket)?.channel === channel2) && (!service2 || p.tickets.find((t) => t.id === r.ticket)?.service === service2)
  );
  const payments = p.payments.filter(
    (x) => x.date >= from && x.date <= to && (!channel2 || p.tickets.find((t) => t.id === x.ticket)?.channel === channel2) && (!service2 || p.tickets.find((t) => t.id === x.ticket)?.service === service2)
  );
  const products = new Map(
    sellable(s).map((r) => [
      r.id,
      {
        id: r.id,
        name: r.name,
        category: r.category || "Autres",
        quantity: 0,
        returned: 0,
        ttc: 0,
        ht: 0,
        tax: 0,
        discount: 0,
        cost: 0,
        unknownCost: false,
        daily: {}
      }
    ])
  );
  const taxMap = /* @__PURE__ */ new Map(), daily = {}, hourly = {};
  const taxAdd = (rate2, ht2, tax) => {
    const r = taxMap.get(rate2) || { rate: rate2, ht: 0, tax: 0 };
    r.ht += ht2;
    r.tax += tax;
    taxMap.set(rate2, r);
  };
  for (const t of ts) {
    daily[t.date] = (daily[t.date] || 0) + t.ttc;
    const hr = parisHour(t.occurredAt);
    hourly[hr] = (hourly[hr] || 0) + t.ttc;
    for (const l of t.lines) {
      const a = products.get(l.recipe || l.externalArticle) || {
        id: l.recipe || l.externalArticle,
        name: l.name,
        category: l.category,
        quantity: 0,
        returned: 0,
        ttc: 0,
        ht: 0,
        tax: 0,
        discount: 0,
        cost: 0,
        unknownCost: false,
        daily: {}
      };
      a.quantity += l.quantity;
      a.ttc += l.ttc;
      a.ht += l.ht;
      a.tax += l.tax;
      a.discount += l.discount;
      a.daily[t.date] = (a.daily[t.date] || 0) + l.quantity;
      a.unknownCost ||= l.cost === null;
      a.cost += (l.cost || 0) * l.quantity;
      products.set(a.id, a);
      taxAdd(l.rate, l.ht, l.tax);
    }
  }
  for (const r of refunds) {
    const hr = parisHour(r.at);
    hourly[hr] = (hourly[hr] || 0) - r.amount;
    daily[r.date] = (daily[r.date] || 0) - r.amount;
    for (const l of r.lines) {
      let a = products.get(l.recipe || l.externalArticle);
      if (!a) {
        const original = p.tickets.find((t) => t.id === r.ticket)?.lines.find((x) => x.id === l.line);
        if (original) {
          a = {
            id: l.recipe || l.externalArticle,
            name: original.name,
            category: original.category,
            quantity: 0,
            returned: 0,
            ttc: 0,
            ht: 0,
            tax: 0,
            discount: 0,
            cost: 0,
            unknownCost: true,
            daily: {}
          };
          products.set(a.id, a);
        }
      }
      if (a) {
        a.returned += l.quantity;
        a.ttc -= l.ttc;
        a.ht -= l.ht;
        a.tax -= l.tax;
      }
      taxAdd(l.rate, -l.ht, -l.tax);
    }
  }
  const gross = sum3(ts, (t) => t.gross), discount = sum3(ts, (t) => t.discount), refund = sum3(refunds, (r) => r.amount), ttc = sum3(ts, (t) => t.ttc) - refund, ht = sum3(ts, (t) => t.ht) - sum3(refunds, (r) => sum3(r.lines, (l) => l.ht));
  return {
    tickets: selected3.filter(
      (t) => !query || [t.number, t.operator, t.table, ...t.lines.map((l) => l.name)].join(" ").toLowerCase().includes(query.toLowerCase())
    ),
    payments,
    refunds,
    products: [...products.values()].filter((x) => !query || x.name.toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.ttc - a.ttc),
    gross,
    discount,
    refund,
    ttc,
    ht,
    tax: ttc - ht,
    taxRows: [...taxMap.values()].sort((a, b) => a.rate - b.rate),
    covers: sum3(ts, (t) => t.covers),
    count: ts.length,
    average: ts.length ? Math.round(ttc / ts.length) : 0,
    outstanding: sum3(ts, (t) => ticketBalance(p, t)),
    collected: sum3(payments, (x) => x.amount) - refund,
    tips: sum3(payments, (x) => x.tip),
    daily: Object.entries(daily).sort().map(([date14, value]) => ({ date: date14, value })),
    hourly: Object.entries(hourly).sort().map(([hour, value]) => ({ hour, value })),
    ids: ids3
  };
}

// vendor/syntonomy/pegolotti-pos/lib/pos-repository.mjs
function emptyState() {
  const state = { revision: 0, operations: [], audit: [], recipes: [], menus: [] };
  normalizePos(state);
  return state;
}
function createPosRepository(db2) {
  if (!db2?.prepare) throw Object.assign(new Error("La caisse enregistr\xE9e est momentan\xE9ment indisponible."), { status: 503 });
  return {
    async read(ownerId) {
      const row = await db2.prepare("SELECT payload,revision FROM pos_states WHERE owner_id=?").bind(ownerId).first();
      if (!row) return emptyState();
      const state = JSON.parse(row.payload);
      normalizePos(state);
      return { ...state, revision: row.revision, recipes: [], menus: [] };
    },
    async save(ownerId, state, revision16) {
      const { recipes: _recipes, menus: _menus, ...owned } = state;
      const token2 = crypto.randomUUID(), now = (/* @__PURE__ */ new Date()).toISOString();
      const statement2 = revision16 === 0 ? db2.prepare("INSERT INTO pos_states(owner_id,payload,revision,write_token,updated_at) VALUES(?,?,1,?,?) ON CONFLICT(owner_id) DO UPDATE SET payload=excluded.payload,revision=pos_states.revision+1,write_token=excluded.write_token,updated_at=excluded.updated_at WHERE pos_states.revision=0").bind(ownerId, JSON.stringify(owned), token2, now) : db2.prepare("UPDATE pos_states SET payload=?,revision=revision+1,write_token=?,updated_at=? WHERE owner_id=? AND revision=?").bind(JSON.stringify(owned), token2, now, ownerId, revision16);
      const result3 = await db2.batch([statement2]);
      return Number(result3[0]?.meta?.changes || 0) === 1;
    }
  };
}

// vendor/syntonomy/pegolotti-pos/lib/pos-service.mjs
init_inject();

// vendor/syntonomy/pegolotti-pos/scripts/restaurant-pos/commands.mjs
init_inject();
function normalizeState(state = {}) {
  state.operations = Array.isArray(state.operations) ? state.operations : [];
  state.audit = Array.isArray(state.audit) ? state.audit : [];
  state.recipes = Array.isArray(state.recipes) ? state.recipes : [];
  state.menus = Array.isArray(state.menus) ? state.menus : [];
  normalizePos(state);
  return state;
}
function applyCommand(original, cmd) {
  const s = normalizeState(structuredClone(original));
  if (!cmd || typeof cmd.type !== "string") invalid11("Type de commande invalide.");
  if (!cmd.id || typeof cmd.id !== "string" || cmd.id.length > 100)
    invalid11("Identifiant d\u2019op\xE9ration requis.");
  if (s.operations.includes(cmd.id)) return { state: s, duplicate: true, label: null };
  if (!cmd.type.startsWith("pos-")) invalid11("Action de caisse non reconnue.");
  const label2 = applyPosCommand(s, cmd);
  s.audit.unshift({
    id: cmd.id,
    at: (/* @__PURE__ */ new Date()).toISOString(),
    label: label2,
    actor: cmd.actor || "restaurant",
    operation: cmd.id,
    kind: cmd.type
  });
  s.audit = s.audit.slice(0, 300);
  s.operations.push(cmd.id);
  s.operations = s.operations.slice(-500);
  return { state: normalizeState(s), duplicate: false, label: label2 };
}

// vendor/syntonomy/pegolotti-pos/lib/pos-boundary.mjs
init_inject();

// vendor/syntonomy/pegolotti-pos/vendor/pegolotti-kit/adapters/money.mjs
init_inject();
var abs11 = (n) => n < 0n ? -n : n;
function gcd13(a, b) {
  a = abs11(a);
  b = abs11(b);
  while (b) [a, b] = [b, a % b];
  return a || 1n;
}
function rational10(n, d = 1n) {
  n = BigInt(n);
  d = BigInt(d);
  if (!d) throw new TypeError("D\xE9nominateur nul.");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd13(n, d);
  return { numerator: String(n / g), denominator: String(d / g) };
}
function decimalToRatio8(value) {
  if (value === null || value === void 0) return null;
  if (typeof value === "object" && /^[-]?\d+$/.test(value.numerator) && /^\d+$/.test(value.denominator) && BigInt(value.denominator) > 0n) return rational10(value.numerator, value.denominator);
  if (typeof value === "number" && !Number.isFinite(value)) throw new TypeError("Montant d\xE9cimal fini requis.");
  const match = String(value).match(/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
  if (!match) throw new TypeError("Montant d\xE9cimal requis.");
  const shift = Number(match[4] || 0) - (match[3] || "").length;
  if (Math.abs(shift) > 1e3) throw new TypeError("Pr\xE9cision de montant hors limites.");
  let n = BigInt((match[1] || "") + match[2] + (match[3] || "")), d = 1n;
  if (shift >= 0) n *= 10n ** BigInt(shift);
  else d = 10n ** BigInt(-shift);
  return rational10(n, d);
}
function centsToRatio5(value) {
  if (value == null) return null;
  if (!Number.isSafeInteger(value)) throw new TypeError("Montant en centimes entiers requis.");
  return rational10(BigInt(value), 100n);
}
function ratioToCentsExact4(value) {
  const ratio6 = decimalToRatio8(value);
  if (!ratio6) return null;
  const n = BigInt(ratio6.numerator) * 100n, d = BigInt(ratio6.denominator);
  if (n % d !== 0n) throw new TypeError("Ce montant ne se repr\xE9sente pas exactement en centimes.");
  const result3 = n / d;
  if (result3 > BigInt(Number.MAX_SAFE_INTEGER) || result3 < BigInt(Number.MIN_SAFE_INTEGER)) throw new TypeError("Montant trop grand.");
  return Number(result3);
}
function moneyFromMajor7(value, currency, taxBasis) {
  return { amount: decimalToRatio8(value), currency: currency || null, taxBasis: taxBasis || null };
}

// vendor/syntonomy/pegolotti-pos/lib/pos-boundary.mjs
var centsFields = /* @__PURE__ */ new Set(["unit", "listUnit", "discount", "ttc", "ht", "tax", "cost", "gross", "amount", "tip", "opening", "expected", "counted", "variance", "refunds", "fee", "received", "refund", "average", "outstanding", "collected", "tips", "value", "supplement"]);
var majorFields = /* @__PURE__ */ new Set(["price", "priceTTC", "supplement", "cost"]);
var isMoney = (value) => value && typeof value === "object" && Object.hasOwn(value, "amount") && Object.hasOwn(value, "currency") && Object.hasOwn(value, "taxBasis");
function basis(key7) {
  return ["ht", "cost", "price"].includes(key7) ? "HT" : ["ttc", "unit", "listUnit", "priceTTC"].includes(key7) ? "TTC" : null;
}
function nativeMajor(value) {
  const ratio6 = decimalToRatio8(value);
  let denominator = BigInt(ratio6.denominator), twos = 0, fives = 0;
  while (denominator % 2n === 0n) {
    denominator /= 2n;
    twos++;
    if (twos > 100) break;
  }
  while (denominator % 5n === 0n) {
    denominator /= 5n;
    fives++;
    if (fives > 100) break;
  }
  if (denominator !== 1n || Math.max(twos, fives) > 100) throw new TypeError("Montant non repr\xE9sentable dans le calcul d\xE9cimal source.");
  const digits = Math.max(twos, fives), scaled = BigInt(ratio6.numerator) * 2n ** BigInt(digits - twos) * 5n ** BigInt(digits - fives);
  const negative = scaled < 0n, text30 = String(negative ? -scaled : scaled).padStart(digits + 1, "0");
  const decimal5 = (negative ? "-" : "") + (digits ? text30.slice(0, -digits) + "." + text30.slice(-digits) : text30), result3 = Number(decimal5), back = decimalToRatio8(result3);
  if (back.numerator !== ratio6.numerator || back.denominator !== ratio6.denominator) throw new TypeError("Pr\xE9cision incompatible avec le calcul source.");
  return result3;
}
function map2(value, direction, path = [], projection3 = false, currency = "EUR") {
  if (value instanceof Set) return [...value];
  if (Array.isArray(value)) return value.map((item, index) => map2(item, direction, [...path, String(index)], projection3, currency));
  if (!value || typeof value !== "object") return value;
  const out = {};
  const localCurrency = Object.hasOwn(value, "currency") ? value.currency : currency;
  for (const [key7, item] of Object.entries(value)) {
    const projected = projection3 || ["recipes", "menus"].includes(key7);
    const major = projected && majorFields.has(key7);
    const money9 = major || !projected && centsFields.has(key7);
    if (money9 && (item === null || typeof item === "number" || isMoney(item))) {
      if (direction === "out") out[key7] = isMoney(item) ? item : { amount: major ? decimalToRatio8(item) : centsToRatio5(item), currency: projected ? localCurrency : "EUR", taxBasis: basis(key7) };
      else if (item === null) out[key7] = null;
      else if (!isMoney(item) || item.amount !== null && item.currency !== "EUR") throw Object.assign(new Error("Montant exact en EUR requis."), { status: 422 });
      else if (basis(key7) && item.taxBasis !== basis(key7)) throw Object.assign(new Error("Base de taxe incompatible avec le montant."), { status: 422 });
      else if (!basis(key7) && item.taxBasis !== null && item.taxBasis !== "TTC") throw Object.assign(new Error("Base de taxe incompatible avec le montant."), { status: 422 });
      else if (item.amount === null) out[key7] = null;
      else out[key7] = major ? nativeMajor(item.amount) : ratioToCentsExact4(item.amount);
    } else out[key7] = map2(item, direction, [...path, key7], projected, localCurrency);
  }
  return out;
}
var toBoundaryState = (state) => map2(state, "out");
var fromBoundaryPayload = (_type, payload) => {
  function requireKnown(value) {
    if (Array.isArray(value)) {
      value.forEach(requireKnown);
      return;
    }
    if (!value || typeof value !== "object") return;
    for (const [key7, item] of Object.entries(value)) {
      if (centsFields.has(key7) && (item === null || isMoney(item) && item.amount === null)) throw Object.assign(new Error("Un montant de commande inconnu ne peut pas \xEAtre enregistr\xE9 comme z\xE9ro."), { status: 422 });
      requireKnown(item);
    }
  }
  requireKnown(payload);
  return map2(payload, "in");
};

// vendor/syntonomy/pegolotti-pos/lib/pos-recipes.mjs
init_inject();
function projectMenuPage(data) {
  if (!data || !Array.isArray(data.items) || !Number.isInteger(data.revision)) throw Object.assign(new Error("La lecture de la carte ne correspond pas au contrat attendu."), { status: 502 });
  const issues = [];
  const recipes = data.items.map((item) => {
    const price2 = item.priceTTC?.amount !== void 0 ? item.priceTTC : null;
    let priceTTC = null;
    if (price2?.currency === "EUR" && price2.taxBasis === "TTC" && price2.amount !== null) {
      try {
        priceTTC = ratioToCentsExact4(price2.amount) / 100;
      } catch {
      }
    }
    const taxRate = typeof item.taxRate === "number" && Number.isFinite(item.taxRate) && item.taxRate >= 0 && item.taxRate <= 100 ? item.taxRate : null;
    const unknowns = [];
    if (taxRate === null) unknowns.push("taxRate");
    if (priceTTC === null) unknowns.push("priceTTC");
    if (!item.id || !item.name) unknowns.push("identity");
    const observedPrice = item.price?.amount !== void 0 ? item.price : moneyFromMajor7(typeof item.price === "number" ? item.price : null, item.currency ?? null, null);
    if (unknowns.length) issues.push({ name: item.name ?? null, sourceRef: { moduleId: "recipes", id: item.id ?? null }, sourceRevision: data.revision, observedPrice, missing: unknowns });
    return {
      id: item.id,
      name: item.name,
      kind: item.kind,
      status: "active",
      sourceRef: { moduleId: "recipes", id: item.id },
      sourceRevision: data.revision,
      version: data.revision,
      currency: item.currency ?? price2?.currency ?? null,
      observedPrice,
      priceTTC,
      taxRate,
      category: item.category ?? "",
      options: [],
      posMetrics: { cost: null },
      sellingFacts: { complete: unknowns.length === 0, missing: unknowns },
      provenance: { sources: item.sources ?? [], recipe: item.recipe ?? null }
    };
  });
  return {
    recipes,
    menus: [],
    recipesStatus: "available",
    revision: data.revision,
    issues,
    total: data.total ?? null,
    offset: data.offset ?? 0,
    limit: data.limit ?? 50,
    nextOffset: data.nextOffset ?? null
  };
}

// vendor/syntonomy/pegolotti-pos/lib/pos-service.mjs
var nativeCommands = /* @__PURE__ */ new Set(["pos-seed", "pos-simulate", "pos-pay", "pos-void", "pos-refund", "pos-cash", "pos-close", "pos-settle", "pos-map", "pos-import"]);
var fail13 = (message2, status2 = 422) => {
  throw Object.assign(new Error(message2), { status: status2 });
};
var canonical25 = (value) => JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
var exportDto = (state, extra = {}) => ({ state: toBoundaryState({ pos: state.pos, recipes: state.recipes, menus: state.menus, revision: state.revision }), revision: state.revision, environment: "sandbox", provider: "simulateur", ...extra });
function createPosService({ repository, readMenu, notify = async () => {
} }) {
  async function recipes(input2 = {}) {
    if (Object.keys(input2).some((key7) => !["offset", "limit"].includes(key7)) || input2.offset !== void 0 && (!Number.isInteger(input2.offset) || input2.offset < 0 || input2.offset > 1e4) || input2.limit !== void 0 && (!Number.isInteger(input2.limit) || input2.limit < 1 || input2.limit > 50)) fail13("Pagination de carte invalide.");
    const result3 = await readMenu(input2);
    if (!result3.ok) throw Object.assign(new Error(result3.error?.message || "Les recettes sont momentan\xE9ment indisponibles."), { status: result3.error?.code === "not_found" ? 404 : 503 });
    return projectMenuPage(result3.data);
  }
  async function completeRecipes() {
    const first = await recipes({ offset: 0, limit: 50 }), items = [...first.recipes], issues = [...first.issues], ids3 = new Set(items.map((item) => item.id));
    let page6 = first;
    if (ids3.size !== items.length) fail13("La carte ne contient pas des identit\xE9s distinctes.", 503);
    while (page6.nextOffset !== null) {
      const offset = page6.nextOffset;
      if (!Number.isSafeInteger(offset) || offset <= page6.offset || offset > 1e4 || !page6.recipes.length) fail13("La pagination de la carte ne peut pas \xEAtre v\xE9rifi\xE9e.", 503);
      const next = await recipes({ offset, limit: 50 });
      if (next.revision !== first.revision || next.offset !== offset || first.total !== null && next.total !== null && next.total !== first.total) fail13("La carte a chang\xE9 pendant sa lecture. Reprenez cette action.", 409);
      for (const item of next.recipes) {
        if (ids3.has(item.id)) fail13("La carte a chang\xE9 pendant sa lecture. Reprenez cette action.", 409);
        ids3.add(item.id);
        items.push(item);
      }
      issues.push(...next.issues);
      page6 = next;
    }
    if (first.total !== null && (!Number.isSafeInteger(first.total) || first.total !== items.length)) fail13("La carte compl\xE8te n\u2019a pas pu \xEAtre v\xE9rifi\xE9e. Reprenez cette action.", 409);
    return { ...first, recipes: items, issues, nextOffset: null };
  }
  async function apply(ownerId, operation, input2, actorId) {
    const type = operation.replaceAll("_", "-");
    if (!nativeCommands.has(type)) fail13("Commande de caisse inconnue.", 404);
    if (!Number.isInteger(input2.revision) || input2.revision < 0) fail13("R\xE9vision de caisse requise.");
    if (typeof input2.commandId !== "string" || !input2.commandId.trim() || input2.commandId.length > 100) fail13("Identifiant d\u2019op\xE9ration requis.");
    if (!input2.payload || typeof input2.payload !== "object" || Array.isArray(input2.payload)) fail13("Arguments de caisse invalides.");
    if (Object.keys(input2).some((key7) => !["revision", "commandId", "payload"].includes(key7))) fail13("Champ de commande non pris en charge.");
    let payload;
    try {
      payload = fromBoundaryPayload(type, input2.payload);
    } catch (error65) {
      fail13(error65.message);
    }
    const state = await repository.read(ownerId), fingerprint6 = canonical25({ type, payload });
    const replay4 = (latest) => {
      if (latest.commandFingerprints?.[input2.commandId] && latest.commandFingerprints[input2.commandId] !== fingerprint6) fail13("Cet identifiant d\u2019op\xE9ration a d\xE9j\xE0 un autre contenu.", 409);
      return exportDto(latest, { duplicate: true, recipesStatus: "not_loaded" });
    };
    if (state.operations.includes(input2.commandId)) return replay4(state);
    if (state.revision !== input2.revision) fail13("La caisse a chang\xE9. Actualisez les valeurs.", 409);
    const needsRecipes = type === "pos-seed" || type === "pos-simulate" || type === "pos-map" || type === "pos-import" && (payload.tickets || []).some((t) => (t.lines || []).some((l) => l.recipe || state.pos.mappings.some((m) => m.externalArticle === l.externalArticle)));
    let projection3 = null;
    if (needsRecipes) {
      projection3 = await completeRecipes();
      state.recipes = projection3.recipes;
      state.menus = projection3.menus;
      if (type === "pos-simulate" && !sellable(state).length) fail13(projection3.recipes.length ? "Aucun article ne dispose des informations de vente n\xE9cessaires : v\xE9rifiez le prix TTC, la TVA et sa disponibilit\xE9 dans votre carte." : "Aucun article n\u2019est enregistr\xE9 dans votre carte. Ajoutez un article avant de simuler une vente.");
    }
    const result3 = applyCommand(state, { id: input2.commandId, type, payload, actor: actorId });
    result3.state.commandFingerprints = { ...state.commandFingerprints ?? {}, [input2.commandId]: fingerprint6 };
    result3.state.commandFingerprints = Object.fromEntries(result3.state.operations.filter((id35) => result3.state.commandFingerprints[id35]).map((id35) => [id35, result3.state.commandFingerprints[id35]]));
    result3.state.revision = state.revision + 1;
    if (!await repository.save(ownerId, result3.state, state.revision)) {
      const latest = await repository.read(ownerId);
      if (latest.operations.includes(input2.commandId)) return replay4(latest);
      fail13("La caisse a chang\xE9. Actualisez les valeurs.", 409);
    }
    try {
      await notify(ownerId);
    } catch {
    }
    return exportDto(result3.state, { duplicate: false, recipesStatus: projection3 ? "available" : "not_loaded", ...projection3 ? { recipeIssues: projection3.issues } : {} });
  }
  return { async execute(ownerId, operation, input2, actorId) {
    if (operation.startsWith("pos_")) return apply(ownerId, operation, input2, actorId);
    if (operation === "get_sellable_items") return toBoundaryState(await recipes(input2));
    const state = await repository.read(ownerId);
    normalizePos(state);
    if (operation === "get_pos" || operation === "open_pos") {
      if (operation === "open_pos") report2(state, Object.fromEntries(["from", "to", "channel", "service", "query"].filter((key7) => input2[key7] !== void 0).map((key7) => [key7, input2[key7]])));
      return exportDto(state, { recipesStatus: "not_loaded" });
    }
    if (operation === "report") return { report: toBoundaryState(report2(state, input2)), revision: state.revision, environment: "sandbox" };
    if (operation === "import_template") return { template: toBoundaryState(importTemplate(state)), environment: "sandbox", provenance: { kind: "fictitious-template", source: "Restaurant3D/importTemplate" } };
    if (operation === "export_csv") {
      const r = report2(state, input2);
      return { filename: "caisse-tickets.csv", mimeType: "text/csv;charset=utf-8", csv: csv([["Ticket", "Jour", "Canal", "Statut", "TTC centimes", "HT centimes", "TVA centimes"], ...r.tickets.map((t) => [t.number, t.date, t.channel, t.status, t.ttc, t.ht, t.tax])]), revision: state.revision, units: "explicit native cents in CSV headers" };
    }
    fail13("Op\xE9ration de caisse inconnue.", 404);
  } };
}

export { createPosRepository, createPosService }
