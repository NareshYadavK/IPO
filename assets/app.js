/* IPO Allotment Odds — UI. Plain JS, no build step (GitHub Pages friendly). */
(function () {
  "use strict";
  const M = window.IPOModel;
  const POLL_MS = 60 * 1000;
  const LS = {
    assumptions: "ipoodds.assumptions",
    manual: "ipoodds.manual",
    edits: "ipoodds.edits",
    calc: "ipoodds.calc"
  };

  const ORDER = ["qib", "nii", "bnii", "snii", "retail", "individual", "employee", "shareholder", "policyholder", "total"];
  const CALC_MAIN = ["retail", "snii", "bnii", "shareholder", "employee", "policyholder", "qib"];
  const CALC_SME = ["individual", "nii", "employee", "qib"];
  const MANUAL_ROWS = {
    MAINBOARD: ["qib", "nii", "bnii", "snii", "retail", "employee", "shareholder", "policyholder"],
    SME: ["qib", "nii", "individual", "employee"]
  };
  const SERIES_COLORS = { qib: "#60a5fa", nii: "#a78bfa", bnii: "#f472b6", snii: "#2dd4bf", retail: "#f59e0b", individual: "#f59e0b", total: "#94a3b8" };

  const state = {
    data: null,
    lastFetch: 0,
    fetchError: null,
    selected: null,
    filter: "ALL",
    search: "",
    assumptions: Object.assign({}, M.DEFAULT_ASSUMPTIONS, load(LS.assumptions, {}), { whatIfMultiplier: 1 }),
    manual: load(LS.manual, {}),
    edits: load(LS.edits, {}),
    calc: load(LS.calc, {}),
    history: {}
  };

  // ------------------------------------------------------------ utils
  function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = (v) => "₹" + Math.round(v).toLocaleString("en-IN");
  const qty = (v) => (v == null || isNaN(v) ? "–" : Math.round(v).toLocaleString("en-IN"));
  const lakh = (v) => (v >= 1e7 ? "₹" + (v / 1e7).toFixed(2) + " Cr" : "₹" + (v / 1e5).toFixed(2) + " L");
  const times = (x) => (x == null || isNaN(x) ? "–" : (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)) + "x");
  function pct(p) {
    if (p == null || isNaN(p)) return "–";
    if (p >= 0.995) return "100%";
    if (p >= 0.1) return (p * 100).toFixed(1) + "%";
    if (p >= 0.01) return (p * 100).toFixed(2) + "%";
    return (p * 100).toFixed(3) + "%";
  }
  const chanceClass = (p) => (p >= 0.5 ? "c-good" : p >= 0.15 ? "c-mid" : "c-bad");
  const chanceColor = (p) => (p >= 0.5 ? "var(--good)" : p >= 0.15 ? "var(--mid)" : "var(--bad)");
  function ago(iso) {
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!isFinite(s)) return "unknown";
    if (s < 90) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " d ago";
  }
  function fmtDate(d) {
    if (!d) return "–";
    const x = new Date(d + "T00:00:00+05:30");
    return isNaN(x) ? d : x.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  }
  function istToday() { return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); }
  function isOpen(ipo) {
    const t = istToday();
    if (ipo.status && /clos/i.test(ipo.status)) return false;
    if (ipo.open && ipo.open > t) return false;
    if (!ipo.close) return true;
    const hour = String(ipo.type).toUpperCase() === "SME" ? "16:00" : "17:00";
    return Date.now() < new Date(ipo.close + "T" + hour + ":00+05:30").getTime();
  }
  function closesIn(ipo) {
    if (!ipo.close) return "";
    const hour = String(ipo.type).toUpperCase() === "SME" ? "16:00" : "17:00";
    const end = new Date(ipo.close + "T" + hour + ":00+05:30").getTime();
    const ms = end - Date.now();
    if (ms <= 0) return "Bidding closed";
    const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3);
    return h >= 24 ? "Closes in " + Math.floor(h / 24) + "d " + (h % 24) + "h" : "Closes in " + h + "h " + m + "m";
  }

  // ------------------------------------------------------------ data
  function allIpos() {
    const fetched = (state.data && state.data.ipos) || [];
    const map = new Map();
    fetched.forEach((i) => map.set(i.symbol, Object.assign({}, i, state.edits[i.symbol] || {})));
    Object.values(state.manual).forEach((m) => {
      const base = map.get(m.symbol);
      map.set(m.symbol, Object.assign({}, base || {}, m, { manual: true, live: base ? base : null }));
    });
    return Array.from(map.values()).sort((a, b) => (isOpen(b) - isOpen(a)) || String(b.close || "").localeCompare(String(a.close || "")));
  }
  function current() { return allIpos().find((i) => i.symbol === state.selected); }

  async function fetchData(manual) {
    try {
      const r = await fetch("data/ipos.json?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const d = await r.json();
      const changed = !state.data || d.updatedAt !== state.data.updatedAt;
      state.data = d;
      state.fetchError = null;
      state.lastFetch = Date.now();
      if (changed || manual) { state.history = {}; renderList(); renderDetail(); }
    } catch (e) {
      state.fetchError = e.message;
      if (!state.data) { renderList(); renderDetail(); }
    }
    renderLive();
  }

  async function loadHistory(sym) {
    if (state.history[sym] !== undefined) return state.history[sym];
    state.history[sym] = null;
    try {
      const r = await fetch("data/history/" + encodeURIComponent(sym.replace(/[^A-Za-z0-9_-]/g, "_")) + ".json?t=" + Date.now(), { cache: "no-store" });
      state.history[sym] = r.ok ? await r.json() : [];
    } catch (e) { state.history[sym] = []; }
    return state.history[sym];
  }

  // ------------------------------------------------------------ live status
  function renderLive() {
    const dot = $("#liveDot"), txt = $("#liveText");
    if (state.fetchError && !state.data) { dot.className = "dot err"; txt.textContent = "Couldn't load data (" + state.fetchError + ")"; return; }
    if (!state.data) return;
    const age = (Date.now() - new Date(state.data.updatedAt).getTime()) / 60000;
    const anyOpen = (state.data.ipos || []).some(isOpen);
    dot.className = "dot " + (age < 30 ? "on" : "stale");
    txt.innerHTML = "Updated " + esc(ago(state.data.updatedAt)) + (anyOpen ? '<span class="lx"> · auto-refresh every 60s</span>' : "");
    txt.title = state.data.source || "";
  }

  // ------------------------------------------------------------ list
  function renderList() {
    const ul = $("#ipoList");
    const q = state.search.toLowerCase();
    const list = allIpos().filter((i) => (state.filter === "ALL" || String(i.type).toUpperCase() === state.filter) &&
      (!q || (i.name + " " + i.symbol).toLowerCase().includes(q)));
    if (!state.selected || !allIpos().some((i) => i.symbol === state.selected)) {
      const fromHash = decodeURIComponent(location.hash.slice(1));
      const all = allIpos();
      state.selected = (all.find((i) => i.symbol === fromHash) || all[0] || {}).symbol || null;
    }
    if (!list.length) {
      ul.innerHTML = '<li class="list-empty">' + (state.data ? "No IPOs match. Open IPOs appear here automatically while bidding is on; use manual mode for anything else." : "Loading…") + "</li>";
      return;
    }
    ul.innerHTML = list.map((i) => {
      const tot = (i.categories && i.categories.total && i.categories.total.times) || (i.overall && i.overall.times);
      const open = isOpen(i);
      return '<li class="ipo-item' + (i.symbol === state.selected ? " sel" : "") + '" data-s="' + esc(i.symbol) + '" tabindex="0">' +
        '<div class="row"><span class="nm" title="' + esc(i.name) + '">' + esc(i.name || i.symbol) + "</span>" +
        '<span class="x">' + times(tot) + "</span></div>" +
        '<div class="row"><span class="sub">' + fmtDate(i.open) + " – " + fmtDate(i.close) + "</span><span>" +
        (String(i.type).toUpperCase() === "SME" ? '<span class="badge sme">SME</span> ' : "") +
        (i.demo ? '<span class="badge demo">sample</span> ' : "") +
        (i.manual ? '<span class="badge manual">your numbers</span> ' : "") +
        '<span class="badge ' + (open ? "open" : "closed") + '">' + (open ? "Open" : "Closed") + "</span></span></div></li>";
    }).join("");
  }

  // ------------------------------------------------------------ detail
  function calcState(ipo) {
    const isSME = String(ipo.type).toUpperCase() === "SME";
    const avail = availableCalcCats(ipo);
    let c = state.calc[ipo.symbol];
    if (!c || !avail.includes(c.cat)) {
      const cat = avail[0] || (isSME ? "individual" : "retail");
      c = { cat, lots: null, pans: 1, gmp: "" };
    }
    if (!c.lots) c.lots = defaultLots(ipo, c.cat);
    state.calc[ipo.symbol] = c;
    return c;
  }
  function defaultLots(ipo, cat) {
    const isSME = String(ipo.type).toUpperCase() === "SME";
    const rules = M.lotRules(Number(ipo.lotSize), Number(ipo.priceHigh || ipo.priceLow), isSME);
    if (!rules.lotValue) return 1;
    return M.applicationRange(cat, rules, isSME).min || 1;
  }
  function availableCalcCats(ipo) {
    const isSME = String(ipo.type).toUpperCase() === "SME";
    const cats = ipo.categories || {};
    return (isSME ? CALC_SME : CALC_MAIN).filter((k) => {
      if (cats[k] && (cats[k].offered || cats[k].times)) return true;
      if ((k === "snii" || k === "bnii") && cats.nii && cats.nii.offered) return true;
      if (k === "individual" && cats.retail) return true;
      return false;
    });
  }

  function renderDetail() {
    const el = $("#detail");
    const ipo = current();
    if (!ipo) { el.innerHTML = '<div class="empty">' + (state.data ? "No IPO selected. Pick one from the list or analyse one manually." : "Loading data…") + "</div>"; return; }
    const isSME = String(ipo.type).toUpperCase() === "SME";
    const cats = ipo.categories || {};
    const rules = M.lotRules(Number(ipo.lotSize), Number(ipo.priceHigh || ipo.priceLow), isSME);
    const c = calcState(ipo);
    const avail = availableCalcCats(ipo);
    const maxTimes = Math.max(1, ...ORDER.map((k) => (cats[k] && cats[k].times) || 0));

    const rows = ORDER.filter((k) => cats[k]).map((k) => {
      const v = cats[k];
      const meta = M.CATEGORY_META[k] || { label: k };
      const label = isSME && k === "nii" ? "NII / HNI (SME)" : meta.label;
      let chanceCell = "";
      if (avail.includes(k) && k !== "qib") {
        const r = M.analyse(ipo, k, defaultLots(ipo, k), { assumptions: state.assumptions });
        chanceCell = r.error ? "–" : '<span class="chance ' + chanceClass(r.p) + '">' + pct(r.p) + "</span>";
      } else if (k === "qib") chanceCell = '<span class="muted">pro-rata</span>';
      const w = v.times ? Math.max(2, Math.min(100, (Math.log10(1 + v.times) / Math.log10(1 + maxTimes)) * 100)) : 0;
      return "<tr><td class=cat>" + esc(label) + (v.label && v.label !== label ? "<small>" + esc(v.label) + "</small>" : "") + "</td>" +
        '<td class="num">' + qty(v.offered) + '</td><td class="num">' + qty(v.bid) + "</td>" +
        '<td class="num"><b>' + times(v.times) + '</b></td><td><div class="bar"><i style="width:' + w + '%"></i></div></td>' +
        '<td class="num">' + chanceCell + "</td></tr>";
    }).join("");

    el.innerHTML =
      (ipo.demo ? '<div class="banner">This is <b>sample data</b> so you can see how the page works. Real open IPOs replace it after the first GitHub Actions run.</div>' : "") +
      (ipo.manual ? '<div class="banner">Showing <b>your own numbers</b> for this IPO (saved in this browser only). ' +
        '<a href="#" id="editManual">Edit</a>' + (ipo.live ? ' · <a href="#" id="revertLive">Use live data instead</a>' : "") + "</div>" : "") +
      '<div class="card"><div class="title-row"><div><h2>' + esc(ipo.name || ipo.symbol) + "</h2>" +
      '<div class="muted" style="margin-top:4px">' + esc(ipo.symbol) + " · " + (isSME ? "SME" : "Mainboard") + " · " + esc(closesIn(ipo)) +
      (ipo.updatedAt ? " · numbers as of " + esc(new Date(ipo.updatedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })) : "") + "</div></div>" +
      '<button class="btn ghost small" id="pasteLatest">Paste latest numbers</button></div>' +
      '<div class="facts">' +
      fact("Open – Close", fmtDate(ipo.open) + " – " + fmtDate(ipo.close)) +
      '<div class="fact"><div class="k">Upper price (₹)</div><input id="fPrice" type="number" step="0.01" value="' + esc(ipo.priceHigh || ipo.priceLow || "") + '"></div>' +
      '<div class="fact"><div class="k">Lot size (shares)</div><input id="fLot" type="number" value="' + esc(ipo.lotSize || "") + '"></div>' +
      fact("1 lot value", rules.lotValue ? inr(rules.lotValue) : "–") +
      (isSME
        ? fact("Individual (2 lots)", rules.lotValue ? inr(rules.lotValue * 2) : "–")
        : fact("Retail max", rules.lotValue ? rules.retailMax + " lots" : "–") +
          fact("sNII min", rules.lotValue ? rules.sniiMin + " lots · " + lakh(rules.sniiMin * rules.lotValue) : "–") +
          fact("bNII min", rules.lotValue ? rules.bniiMin + " lots · " + lakh(rules.bniiMin * rules.lotValue) : "–")) +
      "</div></div>" +

      '<div class="card"><h3>Subscription by category <span class="muted" style="font-size:12.5px">chance shown for the minimum application, 1 PAN</span></h3>' +
      (rows ? '<div class="table-wrap"><table class="subs"><thead><tr><th>Category</th><th class="num">Shares offered</th><th class="num">Shares bid</th><th class="num">Subscribed</th><th></th><th class="num">Chance</th></tr></thead><tbody>' + rows + "</tbody></table></div>"
        : '<p class="muted">No category-wise numbers yet. They usually appear shortly after bidding opens. You can paste them yourself with “Paste latest numbers”.</p>') +
      "</div>" +

      '<div class="card"><h3>Your allotment chances</h3><div class="calc-grid"><div class="inputs">' +
      '<label>Category<select id="cCat">' + avail.map((k) => '<option value="' + k + '"' + (k === c.cat ? " selected" : "") + ">" + esc(isSME && k === "nii" ? "NII / HNI (SME)" : M.CATEGORY_META[k].label) + "</option>").join("") + "</select></label>" +
      '<label>Lots per application<input id="cLots" type="number" min="1" value="' + c.lots + '"></label>' +
      '<label>Number of applications (different PANs)<input id="cPans" type="number" min="1" max="50" value="' + c.pans + '"></label>' +
      '<label>Grey market premium per share, ₹ <span class="muted">(optional)</span><input id="cGmp" type="number" step="0.5" value="' + esc(c.gmp) + '" placeholder="e.g. 45"></label>' +
      '<label>What if subscription ends at ×<b id="wiVal">' + state.assumptions.whatIfMultiplier.toFixed(1) + '</b> today\'s level' +
      '<div class="range-row"><input id="cWhatIf" type="range" min="0.5" max="5" step="0.1" value="' + state.assumptions.whatIfMultiplier + '"></div></label>' +
      '</div><div class="result" id="calcResult"></div></div></div>' +

      '<div class="card"><h3>Which route gives the best odds? <span class="muted" style="font-size:12.5px">minimum application in each category, 1 PAN</span></h3><div class="table-wrap" id="compare"></div></div>' +

      '<div class="card chart"><h3>Subscription through the bidding window</h3><div id="histChart"><p class="muted">Loading…</p></div></div>' +

      '<div class="card"><details class="assume"><summary>Assumptions (tune the application-count estimate)</summary>' +
      '<p class="hint">When the exchange publishes only shares bid, the number of applications is estimated as shares bid ÷ average application size. Larger averages mean fewer applicants and better odds.</p>' +
      '<div class="assume-grid">' +
      assumeInput("retailAvgLots", "Avg lots per retail application", 0.1) +
      assumeInput("shareholderAvgLots", "Avg lots per shareholder application", 0.1) +
      assumeInput("employeeAvgLots", "Avg lots per employee application", 0.1) +
      assumeInput("sniiAvgMultiple", "Avg sNII application ÷ sNII minimum", 0.05) +
      assumeInput("bniiAvgMultiple", "Avg bNII application ÷ bNII minimum", 0.1) +
      assumeInput("smeNiiAvgMultiple", "Avg SME NII application ÷ minimum", 0.1) +
      '</div><button class="btn ghost small" id="resetAssume" style="margin-top:12px">Reset to defaults</button></details></div>';

    bindDetail(ipo);
    renderCalc();
    renderCompare(ipo);
    renderHistory(ipo);
  }
  function fact(k, v) { return '<div class="fact"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + "</div></div>"; }
  function assumeInput(key, label, step) {
    return '<label>' + esc(label) + '<input data-a="' + key + '" type="number" min="1" step="' + step + '" value="' + state.assumptions[key] + '"></label>';
  }

  function bindDetail(ipo) {
    const c = state.calc[ipo.symbol];
    $("#cCat").onchange = (e) => { c.cat = e.target.value; c.lots = defaultLots(ipo, c.cat); $("#cLots").value = c.lots; persistCalc(); renderCalc(); };
    $("#cLots").oninput = (e) => { c.lots = Math.max(1, parseInt(e.target.value, 10) || 1); persistCalc(); renderCalc(); };
    $("#cPans").oninput = (e) => { c.pans = Math.min(50, Math.max(1, parseInt(e.target.value, 10) || 1)); persistCalc(); renderCalc(); };
    $("#cGmp").oninput = (e) => { c.gmp = e.target.value; persistCalc(); renderCalc(); };
    $("#cWhatIf").oninput = (e) => { state.assumptions.whatIfMultiplier = parseFloat(e.target.value); $("#wiVal").textContent = state.assumptions.whatIfMultiplier.toFixed(1); renderCalc(); renderCompare(ipo); };
    const editFact = (key, val) => {
      const v = parseFloat(val);
      if (ipo.manual) { state.manual[ipo.symbol][key] = v || null; save(LS.manual, state.manual); }
      else { state.edits[ipo.symbol] = Object.assign({}, state.edits[ipo.symbol], { [key]: v || null }); save(LS.edits, state.edits); }
      delete state.calc[ipo.symbol];
      renderDetail();
    };
    $("#fPrice").onchange = (e) => editFact("priceHigh", e.target.value);
    $("#fLot").onchange = (e) => editFact("lotSize", e.target.value);
    document.querySelectorAll("[data-a]").forEach((inp) => {
      inp.onchange = () => {
        const v = parseFloat(inp.value);
        if (v > 0) state.assumptions[inp.dataset.a] = v;
        save(LS.assumptions, Object.assign({}, state.assumptions, { whatIfMultiplier: 1 }));
        renderCalc(); renderCompare(ipo); refreshTableChances();
      };
    });
    $("#resetAssume").onclick = () => { state.assumptions = Object.assign({}, M.DEFAULT_ASSUMPTIONS); save(LS.assumptions, {}); renderDetail(); };
    $("#pasteLatest").onclick = () => openManual(ipo);
    const em = $("#editManual"); if (em) em.onclick = (e) => { e.preventDefault(); openManual(ipo); };
    const rl = $("#revertLive"); if (rl) rl.onclick = (e) => { e.preventDefault(); delete state.manual[ipo.symbol]; save(LS.manual, state.manual); renderList(); renderDetail(); };
  }
  function refreshTableChances() { renderDetail(); }
  function persistCalc() { save(LS.calc, state.calc); }

  function renderCalc() {
    const ipo = current(); if (!ipo) return;
    const c = state.calc[ipo.symbol];
    const r = M.analyse(ipo, c.cat, c.lots, { assumptions: state.assumptions, pans: c.pans });
    const box = $("#calcResult");
    if (r.error) { box.innerHTML = '<div class="banner warn">' + esc(r.error) + "</div>"; return; }
    const gmp = parseFloat(c.gmp);
    const isQib = c.cat === "qib";
    const headline = isQib ? r.expectedShares / Math.max(1, r.myShares) : r.p;
    const panBars = [];
    const maxN = Math.max(10, c.pans);
    const topN = Math.min(maxN, 20), pTop = 1 - Math.pow(1 - r.p, topN);
    for (let n = 1; n <= topN; n++) {
      const p = 1 - Math.pow(1 - r.p, n);
      panBars.push('<div class="col' + (n === c.pans ? " me" : "") + '"><b>' + (p >= 0.995 ? "100" : Math.round(p * 100)) + '%</b><i style="height:' + Math.max(2, (p / pTop) * 80) + '%"></i><span>' + n + "</span></div>");
    }
    box.innerHTML =
      '<div class="big"><span class="pct ' + (isQib ? "" : chanceClass(r.p)) + '">' + (isQib ? pct(headline) : pct(r.p)) + "</span>" +
      '<span class="oneIn">' + (isQib ? "of the shares you apply for (expected, pro-rata)" :
        r.p >= 0.995 ? "every valid application should get shares" : "chance per application · about 1 in " + Math.round(r.oneIn).toLocaleString("en-IN")) + "</span></div>" +
      '<div class="gauge"><i style="width:' + Math.max(1, (isQib ? headline : r.p) * 100) + "%;background:" + (isQib ? "var(--blue)" : chanceColor(r.p)) + '"></i></div>' +
      '<div class="stats">' +
      (!isQib && c.pans > 1 ? fact("At least 1 of " + c.pans + " PANs", pct(r.pAny)) : "") +
      (!isQib && c.pans > 2 ? fact("At least 2 of " + c.pans, pct(M.atLeast(c.pans, r.p, 2))) : "") +
      fact("Subscription used", times(r.times)) +
      fact("Amount blocked" + (c.pans > 1 ? " (all PANs)" : ""), inr(r.amountBlocked * c.pans)) +
      fact("Shares if allotted", qty(r.expectedShares) + " (" + qty(r.expectedShares / Number(ipo.lotSize)) + " lot" + (r.expectedShares / ipo.lotSize === 1 ? "" : "s") + ")") +
      fact("Expected shares (all PANs)", r.expectedSharesTotal.toFixed(1)) +
      (r.maxAllottees ? fact("Max winners in category", qty(r.maxAllottees)) : "") +
      (r.applicationsUsed ? fact(r.applicationsEstimated ? "Applications (est.)" : "Applications", qty(r.applicationsUsed)) : "") +
      (gmp ? fact("Expected listing gain", inr(r.expectedSharesTotal * gmp)) : "") +
      (gmp ? fact("Gain if allotted (per PAN)", inr(r.expectedShares * gmp)) : "") +
      "</div>" +
      (!isQib && r.p < 0.995 ? '<div><div class="k muted" style="font-size:12.5px">Chance of at least one allotment vs number of PANs</div><div class="pans">' + panBars.join("") + "</div></div>" : "") +
      '<ul class="notes">' + r.warnings.map((w) => '<li class="w">' + esc(w) + "</li>").join("") + r.notes.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul>";
  }

  function renderCompare(ipo) {
    const el = $("#compare"); if (!el) return;
    const avail = availableCalcCats(ipo).filter((k) => k !== "qib");
    const isSME = String(ipo.type).toUpperCase() === "SME";
    if (!avail.length || !ipo.lotSize) { el.innerHTML = '<p class="muted">Needs category data and lot size.</p>'; return; }
    const rows = avail.map((k) => {
      const lots = defaultLots(ipo, k);
      const r = M.analyse(ipo, k, lots, { assumptions: state.assumptions });
      if (r.error) return "";
      const label = isSME && k === "nii" ? "NII / HNI (SME)" : M.CATEGORY_META[k].label;
      const eligible = k === "employee" ? "employees only" : k === "shareholder" ? "parent-company shareholders" : k === "policyholder" ? "policyholders" : "";
      return "<tr><td class=cat>" + esc(label) + (eligible ? "<small>" + esc(eligible) + "</small>" : "") + "</td>" +
        '<td class="num">' + lots + " lot" + (lots > 1 ? "s" : "") + '</td><td class="num">' + inr(r.amountBlocked) + "</td>" +
        '<td class="num">' + times(r.times) + '</td><td class="num"><span class="chance ' + chanceClass(r.p) + '">' + pct(r.p) + "</span></td>" +
        '<td class="num">' + (r.p >= 0.995 ? "–" : "1 in " + Math.round(r.oneIn).toLocaleString("en-IN")) + '</td><td class="num">' + inr(r.expectedShares * (ipo.priceHigh || ipo.priceLow)) + "</td></tr>";
    }).join("");
    el.innerHTML = '<table class="subs"><thead><tr><th>Category</th><th class="num">Min application</th><th class="num">Blocked</th><th class="num">Subscribed</th><th class="num">Chance</th><th class="num">Odds</th><th class="num">Allotment worth</th></tr></thead><tbody>' + rows + "</tbody></table>";
  }

  async function renderHistory(ipo) {
    const box = $("#histChart");
    if (ipo.manual && !ipo.live) { box.innerHTML = '<p class="muted">History is recorded only for IPOs fetched automatically.</p>'; return; }
    const sym = ipo.symbol;
    const h = await loadHistory(sym);
    if (state.selected !== sym || !$("#histChart")) return;
    if (!h || h.length < 2) { box.innerHTML = '<p class="muted">Not enough snapshots yet. A point is added every time the data job runs during bidding hours.</p>'; return; }
    const keys = ["qib", "nii", "bnii", "snii", "retail", "individual", "total"].filter((k) => h.some((p) => p[k] != null));
    const W = 800, H = 220, P = { l: 44, r: 12, t: 10, b: 26 };
    const ts = h.map((p) => new Date(p.t).getTime());
    const t0 = Math.min(...ts), t1 = Math.max(...ts);
    const vmax = Math.max(1, ...h.flatMap((p) => keys.map((k) => p[k] || 0)));
    const x = (t) => P.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
    const y = (v) => H - P.b - (v / vmax) * (H - P.t - P.b);
    const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const v = vmax * f;
      return '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--line)"/>' +
        '<text x="' + (P.l - 6) + '" y="' + (y(v) + 4) + '" fill="var(--muted)" font-size="11" text-anchor="end">' + times(v) + "</text>";
    }).join("");
    const days = [...new Set(h.map((p) => p.t.slice(0, 10)))].map((d) => {
      const t = new Date(h.find((p) => p.t.startsWith(d)).t).getTime();
      return '<text x="' + x(t) + '" y="' + (H - 6) + '" fill="var(--muted)" font-size="11">' + fmtDate(d) + "</text>";
    }).join("");
    const lines = keys.map((k) => {
      const pts = h.filter((p) => p[k] != null).map((p) => x(new Date(p.t).getTime()).toFixed(1) + "," + y(p[k]).toFixed(1));
      return '<polyline fill="none" stroke="' + (SERIES_COLORS[k] || "#999") + '" stroke-width="' + (k === "total" ? 1.5 : 2.2) + '"' + (k === "total" ? ' stroke-dasharray="4 3"' : "") + ' points="' + pts.join(" ") + '"/>';
    }).join("");
    box.innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="Subscription over time">' + grid + days + lines + "</svg>" +
      '<div class="legend">' + keys.map((k) => '<span><i style="background:' + SERIES_COLORS[k] + '"></i>' + esc(M.CATEGORY_META[k].label) + "</span>").join("") + "</div>";
  }

  // ------------------------------------------------------------ manual entry
  let editingSymbol = null;
  function openManual(ipo) {
    const dlg = $("#manualDlg"), f = $("#manualForm");
    editingSymbol = ipo ? ipo.symbol : null;
    $("#manualTitle").textContent = ipo ? "Paste latest numbers — " + (ipo.name || ipo.symbol) : "Analyse an IPO manually";
    f.name.value = ipo ? ipo.name || "" : "";
    f.type.value = ipo ? (String(ipo.type).toUpperCase() === "SME" ? "SME" : "MAINBOARD") : "MAINBOARD";
    f.priceHigh.value = ipo ? ipo.priceHigh || ipo.priceLow || "" : "";
    f.lotSize.value = ipo ? ipo.lotSize || "" : "";
    f.close.value = ipo ? ipo.close || "" : "";
    $("#manualDelete").hidden = !(ipo && ipo.manual);
    drawManualRows(ipo ? ipo.categories || {} : {});
    f.type.onchange = () => drawManualRows(readManualRows());
    dlg.showModal();
  }
  function drawManualRows(cats) {
    const type = $("#manualForm").type.value;
    $("#manualRows").innerHTML = MANUAL_ROWS[type].map((k) => {
      const v = cats[k] || {};
      const label = type === "SME" && k === "nii" ? "NII / HNI" : M.CATEGORY_META[k].label;
      return '<tr data-k="' + k + '"><td>' + esc(label) + "</td>" +
        ["offered", "bid", "times", "applications"].map((f) => '<td><input type="number" step="any" min="0" data-f="' + f + '" value="' + (v[f] != null ? v[f] : "") + '"></td>').join("") + "</tr>";
    }).join("");
  }
  function readManualRows() {
    const cats = {};
    document.querySelectorAll("#manualRows tr").forEach((tr) => {
      const g = (f) => { const v = parseFloat(tr.querySelector('[data-f="' + f + '"]').value); return isFinite(v) ? v : null; };
      const offered = g("offered"); let bid = g("bid"); let t = g("times"); const apps = g("applications");
      if (!offered && !t) return;
      if (bid == null && offered && t != null) bid = offered * t;
      if (t == null && offered && bid != null) t = bid / offered;
      cats[tr.dataset.k] = { offered, bid, times: t, applications: apps };
    });
    return cats;
  }
  function saveManual(e) {
    e.preventDefault();
    const f = $("#manualForm");
    const cats = readManualRows();
    if (!Object.keys(cats).length) { alert("Enter at least one category (shares offered plus shares bid or times subscribed)."); return; }
    const sym = editingSymbol || "MANUAL-" + f.name.value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 30);
    state.manual[sym] = {
      symbol: sym, name: f.name.value.trim(), type: f.type.value,
      priceHigh: parseFloat(f.priceHigh.value), lotSize: parseInt(f.lotSize.value, 10),
      close: f.close.value || null, open: (current() && editingSymbol && current().open) || null,
      categories: cats, updatedAt: new Date().toISOString()
    };
    save(LS.manual, state.manual);
    delete state.calc[sym];
    state.selected = sym;
    $("#manualDlg").close();
    renderList(); renderDetail();
  }

  // ------------------------------------------------------------ boot
  function select(sym) {
    state.selected = sym;
    history.replaceState(null, "", "#" + encodeURIComponent(sym));
    renderList(); renderDetail();
    if (window.innerWidth < 900) $("#detail").scrollIntoView({ behavior: "smooth" });
  }
  $("#ipoList").addEventListener("click", (e) => { const li = e.target.closest(".ipo-item"); if (li) select(li.dataset.s); });
  $("#ipoList").addEventListener("keydown", (e) => { const li = e.target.closest(".ipo-item"); if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(li.dataset.s); } });
  $("#search").addEventListener("input", (e) => { state.search = e.target.value; renderList(); });
  $("#typeFilter").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    state.filter = b.dataset.f;
    document.querySelectorAll("#typeFilter button").forEach((x) => x.classList.toggle("on", x === b));
    renderList();
  });
  $("#refreshBtn").onclick = () => fetchData(true);
  $("#addManual").onclick = () => openManual(null);
  $("#manualCancel").onclick = () => $("#manualDlg").close();
  $("#manualDelete").onclick = () => {
    if (!editingSymbol) return;
    delete state.manual[editingSymbol]; save(LS.manual, state.manual);
    $("#manualDlg").close(); state.selected = null; renderList(); renderDetail();
  };
  $("#manualForm").addEventListener("submit", saveManual);
  window.addEventListener("hashchange", () => { const s = decodeURIComponent(location.hash.slice(1)); if (s && s !== state.selected && allIpos().some((i) => i.symbol === s)) select(s); });

  fetchData();
  setInterval(() => { if (!document.hidden) fetchData(); }, POLL_MS);
  setInterval(renderLive, 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - state.lastFetch > POLL_MS) fetchData(); });
})();
