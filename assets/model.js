/*
 * IPO allotment probability model (India, SEBI ICDR rules).
 * Pure functions, no DOM. Works in the browser (window.IPOModel) and in Node (module.exports).
 *
 * Core idea for every lottery-style category:
 *   max allottees      = reserved shares / minimum allotment (shares)
 *   applications (est) = shares bid / average application size (shares)
 *   P(allotment)       = min(1, max allottees / applications)
 * If the exchange/registrar publishes the actual application count, that is used instead of the estimate.
 */
(function (root) {
  "use strict";

  const TWO_LAKH = 200000;
  const TEN_LAKH = 1000000;

  // Default behavioural assumptions (editable in the UI).
  const DEFAULT_ASSUMPTIONS = {
    retailAvgLots: 1.4,        // average lots per retail application (many apply 1 lot, some apply max)
    shareholderAvgLots: 1.4,
    employeeAvgLots: 2.0,
    sniiAvgMultiple: 1.25,     // avg sNII application ÷ minimum sNII application
    bniiAvgMultiple: 1.8,      // avg bNII application ÷ minimum bNII application (₹10L+)
    smeNiiAvgMultiple: 1.6,    // avg SME NII application ÷ minimum SME NII application
    whatIfMultiplier: 1        // scale today's subscription to see "what if it ends higher"
  };

  const CATEGORY_META = {
    qib:         { label: "QIB",                         basis: "proportionate" },
    nii:         { label: "NII / HNI (total)",           basis: "aggregate" },
    snii:        { label: "Small HNI (sNII ₹2–10L)",     basis: "lottery" },
    bnii:        { label: "Big HNI (bNII > ₹10L)",       basis: "lottery" },
    retail:      { label: "Retail (RII ≤ ₹2L)",          basis: "lottery" },
    individual:  { label: "Individual Investor (SME)",   basis: "lottery" },
    employee:    { label: "Employee",                    basis: "lottery" },
    shareholder: { label: "Shareholder",                 basis: "lottery" },
    policyholder:{ label: "Policyholder",                basis: "lottery" },
    anchor:      { label: "Anchor",                      basis: "info" },
    total:       { label: "Total",                       basis: "aggregate" }
  };

  /** Lot boundaries for each category at the upper price band. */
  function lotRules(lotSize, price, isSME) {
    const lotValue = lotSize * price;
    if (!lotSize || !price) return { lotValue: 0 };
    if (isSME) {
      // Since 2025 SME rules: Individual Investor applies exactly 2 lots (> ₹2L); NII applies more than 2 lots.
      return { lotValue, individualLots: 2, niiMinLots: 3, niiMinAllotLots: 2 };
    }
    const retailMax = Math.max(1, Math.floor(TWO_LAKH / lotValue));
    const sniiMin = Math.floor(TWO_LAKH / lotValue) + 1;
    const sniiMax = Math.max(sniiMin, Math.floor(TEN_LAKH / lotValue));
    const bniiMin = Math.floor(TEN_LAKH / lotValue) + 1;
    return { lotValue, retailMin: 1, retailMax, sniiMin, sniiMax, bniiMin, employeeMax: Math.floor(500000 / lotValue) };
  }

  /** Valid application range (in lots) for a category. */
  function applicationRange(cat, rules, isSME) {
    if (isSME) {
      if (cat === "individual" || cat === "retail") return { min: 2, max: 2 };
      if (cat === "nii") return { min: 3, max: 9999 };
      return { min: 2, max: 9999 };
    }
    switch (cat) {
      case "retail": case "shareholder": case "policyholder": return { min: 1, max: rules.retailMax };
      case "employee": return { min: 1, max: Math.max(1, rules.employeeMax) };
      case "snii": return { min: rules.sniiMin, max: rules.sniiMax };
      case "bnii": return { min: rules.bniiMin, max: 99999 };
      case "qib": return { min: rules.bniiMin, max: 999999 };
      default: return { min: 1, max: 99999 };
    }
  }

  /** Minimum allotment (shares) and average application size (shares) used for the estimate. */
  function categoryParams(cat, lotSize, rules, isSME, a) {
    if (isSME) {
      if (cat === "individual" || cat === "retail")
        return { minAllot: 2 * lotSize, avgApp: 2 * lotSize };
      if (cat === "nii")
        return { minAllot: 2 * lotSize, avgApp: rules.niiMinLots * lotSize * a.smeNiiAvgMultiple };
      return { minAllot: 2 * lotSize, avgApp: 2 * lotSize };
    }
    switch (cat) {
      case "retail":       return { minAllot: lotSize, avgApp: lotSize * a.retailAvgLots };
      case "shareholder":
      case "policyholder": return { minAllot: lotSize, avgApp: lotSize * a.shareholderAvgLots };
      case "employee":     return { minAllot: lotSize, avgApp: lotSize * a.employeeAvgLots };
      case "snii":         return { minAllot: rules.sniiMin * lotSize, avgApp: rules.sniiMin * lotSize * a.sniiAvgMultiple };
      // bNII winners also get the *minimum NII* application (≈ ₹2L worth), not ₹10L.
      case "bnii":         return { minAllot: rules.sniiMin * lotSize, avgApp: rules.bniiMin * lotSize * a.bniiAvgMultiple };
      default: return null;
    }
  }

  /**
   * Analyse one application.
   * @param {object} ipo      normalized IPO record (see data/ipos.json)
   * @param {string} cat      category key
   * @param {number} myLots   lots in your application
   * @param {object} opts     { assumptions, pans }
   */
  function analyse(ipo, cat, myLots, opts) {
    const a = Object.assign({}, DEFAULT_ASSUMPTIONS, (opts && opts.assumptions) || {});
    const pans = Math.max(1, Math.floor((opts && opts.pans) || 1));
    const isSME = String(ipo.type || "").toUpperCase() === "SME";
    const lotSize = Number(ipo.lotSize) || 0;
    const price = Number(ipo.priceHigh || ipo.priceLow) || 0;
    const rules = lotRules(lotSize, price, isSME);
    const out = { cat, isSME, rules, notes: [], warnings: [] };

    if (!lotSize || !price) {
      out.error = "Lot size and price are needed. Enter them in the IPO details panel.";
      return out;
    }

    let c = resolveCategory(ipo, cat, out);
    if (!c) {
      out.error = "No subscription data for this category yet.";
      return out;
    }
    const offered = Number(c.offered) || 0;
    let bid = Number(c.bid) || 0;
    let times = Number(c.times);
    if (!isFinite(times) || times <= 0) times = offered > 0 ? bid / offered : 0;
    if (a.whatIfMultiplier && a.whatIfMultiplier !== 1) {
      times *= a.whatIfMultiplier;
      bid = times * offered;
      out.notes.push(`What-if: subscription scaled ×${a.whatIfMultiplier}.`);
    }
    out.times = times;
    out.offered = offered;

    const myShares = myLots * lotSize;
    out.myShares = myShares;
    out.amountBlocked = myShares * price;

    const range = applicationRange(cat, rules, isSME);
    out.range = range;
    if (myLots < range.min || myLots > range.max) {
      out.warnings.push(`For this category an application must be ${range.min}${range.max < 9999 ? "–" + range.max : "+"} lots.`);
    }

    // QIB: proportionate, no lottery.
    if (cat === "qib") {
      const ratio = times > 1 ? 1 / times : 1;
      out.basis = "proportionate";
      out.p = 1;
      out.expectedShares = Math.floor(myShares * ratio);
      out.notes.push("QIB allotment is proportionate at the lead managers' discretion; anchor investors are excluded.");
      return finish(out, pans, price);
    }

    // Not oversubscribed → full allotment.
    if (times <= 1 || bid <= offered) {
      out.basis = "full";
      out.p = 1;
      out.expectedShares = myShares;
      out.notes.push("Category is not oversubscribed yet: every valid bid at cut-off would be allotted in full.");
      return finish(out, pans, price);
    }

    const params = categoryParams(cat, lotSize, rules, isSME, a);
    if (!params) {
      out.error = "This category is reported only as an aggregate. Choose a sub-category.";
      return out;
    }
    const maxAllottees = Math.floor(offered / params.minAllot);
    const actualApps = Number(c.applications) || 0;
    const apps = actualApps > 0 ? actualApps : bid / params.avgApp;
    out.applicationsUsed = apps;
    out.applicationsEstimated = !(actualApps > 0);
    out.maxAllottees = maxAllottees;
    out.minAllotShares = params.minAllot;

    const p = Math.min(1, maxAllottees / apps);
    out.p = p;
    out.basis = "lottery";

    if (p >= 1) {
      // Everyone gets the minimum; leftover shares go pro-rata on the excess over the minimum.
      const leftover = offered - apps * params.minAllot;
      const excessBid = bid - apps * params.minAllot;
      const myExcess = Math.max(0, myShares - params.minAllot);
      const extra = excessBid > 0 ? (myExcess * leftover) / excessBid : 0;
      out.expectedShares = Math.min(myShares, Math.floor(params.minAllot + Math.max(0, extra)));
      out.basis = "min+prorata";
      out.notes.push("Enough shares for every applicant to get the minimum; the rest is shared pro-rata.");
    } else {
      out.expectedShares = Math.min(myShares, params.minAllot);
      if (cat === "retail" || cat === "shareholder" || cat === "snii" || cat === "bnii" || cat === "individual") {
        out.notes.push("Applying for more lots does not raise your lottery odds in this category; it only blocks more money. Applying from more PANs does.");
      }
    }
    if (cat === "bnii") out.notes.push(`bNII winners get the minimum NII application (${rules.sniiMin} lots ≈ ₹${fmtL(rules.sniiMin * rules.lotValue)}), not ₹10L.`);
    if (out.applicationsEstimated) out.notes.push("Application count is estimated from shares bid ÷ average application size (see Assumptions).");
    return finish(out, pans, price);
  }

  function resolveCategory(ipo, cat, out) {
    const cats = ipo.categories || {};
    if (cats[cat] && (cats[cat].offered || cats[cat].times)) return cats[cat];
    // SME individual investor may be published as "retail" or vice versa.
    if (cat === "individual" && cats.retail) return cats.retail;
    if (cat === "retail" && cats.individual) return cats.individual;
    // sNII/bNII fallback: split NII 1/3 : 2/3 and assume the same subscription multiple.
    if ((cat === "snii" || cat === "bnii") && cats.nii && cats.nii.offered) {
      const share = cat === "snii" ? 1 / 3 : 2 / 3;
      const times = Number(cats.nii.times) || (cats.nii.bid / cats.nii.offered);
      out.warnings.push("sNII/bNII split not published yet; using total NII subscription for both.");
      return { offered: cats.nii.offered * share, bid: cats.nii.offered * share * times, times };
    }
    return null;
  }

  function finish(out, pans, price) {
    const p = out.p;
    out.pans = pans;
    out.pAny = 1 - Math.pow(1 - p, pans);
    out.oneIn = p > 0 ? 1 / p : Infinity;
    out.expectedSharesPerPan = p * (out.expectedShares || 0);
    out.expectedSharesTotal = out.expectedSharesPerPan * pans;
    out.expectedValueTotal = out.expectedSharesTotal * price;
    return out;
  }

  /** Chance of at least k winners across n PANs (binomial). */
  function atLeast(n, p, k) {
    let s = 0;
    for (let i = k; i <= n; i++) s += binom(n, i) * Math.pow(p, i) * Math.pow(1 - p, n - i);
    return s;
  }
  function binom(n, k) { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; }
  function fmtL(v) { return (v / 100000).toFixed(2) + "L"; }

  const api = { DEFAULT_ASSUMPTIONS, CATEGORY_META, lotRules, applicationRange, analyse, atLeast };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.IPOModel = api;
})(typeof window !== "undefined" ? window : this);
