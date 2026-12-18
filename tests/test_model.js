const M = require("../assets/model.js");
const data = require("../data/ipos.json");
const main = data.ipos[0], sme = data.ipos[1];
const assert = require("assert");
const r = M.analyse(main, "retail", 1, {pans: 3});
console.log("retail", r.p.toFixed(4), r.pAny.toFixed(4), r.expectedShares, r.rules);
assert(Math.abs(r.p - (4200000/35)/(63000000/(35*1.4))) < 1e-9);
const b = M.analyse(main, "bnii", 69, {});
console.log("bnii", b.p.toFixed(4), b.expectedShares);
assert(Math.abs(b.p - Math.floor(1200000/(14*35))/(54000000/(69*35*1.8))) < 1e-9);
const s = M.analyse(main, "snii", 14, {});
console.log("snii", s.p.toFixed(4));
const e = M.analyse(main, "employee", 2, {});
console.log("employee", e.p, e.basis, e.expectedShares);
const q = M.analyse(main, "qib", 1000, {});
console.log("qib", q.expectedShares);
const i = M.analyse(sme, "individual", 2, {});
console.log("sme ind", i.p.toFixed(4), i.warnings);
assert(Math.abs(i.p - 1/40) < 1e-9);
const n = M.analyse(sme, "nii", 3, {});
console.log("sme nii", n.p.toFixed(4));
// not oversubscribed
const u = M.analyse({...main, categories:{retail:{offered:100,bid:50}}}, "retail", 2, {});
assert(u.p === 1 && u.expectedShares === 70);
// min + prorata case
const mp = M.analyse({...main, categories:{retail:{offered:35000,bid:70000,applications:500}}}, "retail", 4, {});
console.log("min+prorata", mp.p, mp.basis, mp.expectedShares);
assert(mp.p === 1 && mp.expectedShares > 35 && mp.expectedShares < 140);
// fallback split
const f = M.analyse({...main, categories:{nii:main.categories.nii}}, "bnii", 69, {});
console.log("fallback", f.p.toFixed(4), f.warnings);
console.log("atLeast", M.atLeast(5, 0.1, 1).toFixed(4));
console.log("ALL OK");
