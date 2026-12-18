#!/usr/bin/env python3
"""
Fetch live IPO subscription data from NSE's public website JSON and write data/ipos.json
(plus a per-IPO history file used for the intraday subscription chart).

Runs inside GitHub Actions on a schedule (see .github/workflows/update-data.yml).
NSE endpoints are undocumented and field names change from time to time, so the parser
matches fields by pattern rather than by exact name. Anything it cannot find can be filled
in through data/overrides.json.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
HIST = DATA / "history"
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))

BASE = "https://www.nseindia.com"
HEADERS = {
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                   "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": BASE + "/market-data/all-upcoming-issues-ipo",
}

# ---------------------------------------------------------------- helpers

def num(v):
    """'1,23,456.78' -> 123456.78 ; '-' / None -> None"""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[^\d.\-]", "", str(v))
    if s in ("", "-", ".", "-."):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def pick(d: dict, include: str, exclude: str | None = None):
    """First value in dict whose key matches regex `include` (and not `exclude`)."""
    for k, v in d.items():
        kl = k.lower()
        if re.search(include, kl) and not (exclude and re.search(exclude, kl)):
            return v
    return None


def classify(label: str) -> str | None:
    """Map an exchange category label to our category key."""
    s = (label or "").lower()
    if "anchor" in s:
        return "anchor"
    if "market maker" in s:
        return None
    if re.search(r"qualified|qib", s):
        return "qib"
    # sNII / bNII before generic NII
    if re.search(r"(more than|above|greater|>)\s*(rs\.?\s*)?(10|ten)\s*la", s) or "bnii" in s or "big" in s:
        return "bnii"
    if re.search(r"(2|two)\s*la.*(10|ten)\s*la", s) or re.search(r"(less than|upto|up to|<=?)\s*(rs\.?\s*)?(10|ten)\s*la", s) \
            or "snii" in s or "small" in s:
        return "snii"
    if re.search(r"non[\s-]*institution|\bnii\b|\bhni\b", s):
        return "nii"
    if "retail" in s or re.search(r"\brii\b", s):
        return "retail"
    if "individual" in s:
        return "individual"
    if "employee" in s:
        return "employee"
    if "policy" in s:
        return "policyholder"
    if "shareholder" in s:
        return "shareholder"
    if s.strip().startswith("total") or s.strip() == "total":
        return "total"
    return None


def iter_dict_lists(obj):
    if isinstance(obj, list):
        if obj and all(isinstance(x, dict) for x in obj):
            yield obj
        for x in obj:
            yield from iter_dict_lists(x)
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from iter_dict_lists(v)


def parse_categories(payload) -> dict:
    """Extract {cat: {offered, bid, times, applications}} from a category-wise bid payload."""
    out: dict = {}
    for rows in iter_dict_lists(payload):
        if not any(pick(r, r"categor") for r in rows):
            continue
        for r in rows:
            label = pick(r, r"categor")
            if not isinstance(label, str):
                continue
            key = classify(label)
            if not key or key in out:
                continue
            offered = num(pick(r, r"offer|reserv"))
            bid = num(pick(r, r"bid", exclude=r"offer|reserv|time|applic"))
            times = num(pick(r, r"time|meant|subscri"))
            apps = num(pick(r, r"applic"))
            if offered is None and bid is None and times is None:
                continue
            if times is None and offered and bid is not None:
                times = bid / offered
            out[key] = {"label": label.strip(), "offered": offered, "bid": bid,
                        "times": round(times, 4) if times is not None else None,
                        "applications": apps}
    return out


def parse_date(s):
    if not s:
        return None
    for fmt in ("%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d", "%d %b %Y", "%b %d, %Y"):
        try:
            return dt.datetime.strptime(str(s).strip()[:11], fmt).date().isoformat()
        except ValueError:
            continue
    return None


def parse_price_band(text):
    nums = [num(x) for x in re.findall(r"\d[\d,]*\.?\d*", str(text or ""))]
    nums = [n for n in nums if n]
    if not nums:
        return None, None
    return min(nums), max(nums)


def deep_find(obj, include, exclude=None):
    """Search nested dict/list for a numeric value under a key matching regex."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            if re.search(include, k.lower()) and not (exclude and re.search(exclude, k.lower())):
                n = num(v) if not isinstance(v, (dict, list)) else None
                if n:
                    return n
        for v in obj.values():
            r = deep_find(v, include, exclude)
            if r:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = deep_find(v, include, exclude)
            if r:
                return r
    return None


def deep_find_text(obj, include):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if re.search(include, k.lower()) and isinstance(v, str) and re.search(r"\d", v):
                return v
        for v in obj.values():
            r = deep_find_text(v, include)
            if r:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = deep_find_text(v, include)
            if r:
                return r
    return None

# ---------------------------------------------------------------- NSE client

class NSE:
    def __init__(self):
        self.s = requests.Session()
        self.s.headers.update(HEADERS)
        for path in ("/", "/market-data/all-upcoming-issues-ipo"):
            try:
                self.s.get(BASE + path, timeout=20)
            except requests.RequestException as e:
                print(f"warm-up {path} failed: {e}", file=sys.stderr)

    def get(self, path, params=None, tries=3):
        last = None
        for i in range(tries):
            try:
                r = self.s.get(BASE + path, params=params, timeout=25)
                if r.status_code == 200 and r.text.strip():
                    return r.json()
                last = f"HTTP {r.status_code}"
            except (requests.RequestException, ValueError) as e:
                last = str(e)
            time.sleep(2 + 2 * i)
            if i == 0:  # refresh cookies once
                try:
                    self.s.get(BASE + "/market-data/all-upcoming-issues-ipo", timeout=20)
                except requests.RequestException:
                    pass
        print(f"GET {path} {params or ''} failed: {last}", file=sys.stderr)
        return None

# ---------------------------------------------------------------- main

def normalize_issue(item: dict) -> dict:
    series = str(pick(item, r"series") or "EQ").upper()
    low, high = parse_price_band(pick(item, r"price|band"))
    return {
        "symbol": str(pick(item, r"^symbol") or "").strip(),
        "name": str(pick(item, r"compan|name") or "").strip(),
        "series": series,
        "type": "SME" if series in ("SME", "ST", "SM") or "sme" in str(pick(item, r"type|segment") or "").lower() else "MAINBOARD",
        "open": parse_date(pick(item, r"start|open")),
        "close": parse_date(pick(item, r"end|clos")),
        "status": pick(item, r"status"),
        "priceLow": low,
        "priceHigh": high,
        "lotSize": num(pick(item, r"lot|minbid|marketlot")),
        "issueSize": pick(item, r"issuesize|size"),
        "overall": {
            "offered": num(pick(item, r"offer")),
            "bid": num(pick(item, r"bid", exclude=r"offer|minbid")),
            "times": num(pick(item, r"time")),
        },
    }


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def append_history(symbol: str, now_iso: str, cats: dict):
    HIST.mkdir(parents=True, exist_ok=True)
    f = HIST / f"{re.sub(r'[^A-Za-z0-9_-]', '_', symbol)}.json"
    h = load_json(f, [])
    point = {"t": now_iso, **{k: v.get("times") for k, v in cats.items() if v.get("times") is not None}}
    if h and {k: v for k, v in h[-1].items() if k != "t"} == {k: v for k, v in point.items() if k != "t"}:
        return  # unchanged
    h.append(point)
    f.write_text(json.dumps(h[-400:], separators=(",", ":")))


def main():
    now = dt.datetime.now(IST).replace(microsecond=0)
    now_iso = now.isoformat()
    overrides = load_json(DATA / "overrides.json", {})
    previous = {i["symbol"]: i for i in load_json(DATA / "ipos.json", {}).get("ipos", [])}

    nse = NSE()
    current = nse.get("/api/ipo-current-issue")
    if current is None:
        print("Could not reach NSE; keeping previous data.", file=sys.stderr)
        return 1
    items = current if isinstance(current, list) else (current.get("data") or [])

    ipos = []
    for item in items:
        if not isinstance(item, dict):
            continue
        ipo = normalize_issue(item)
        sym = ipo["symbol"]
        if not sym:
            continue

        cat_payload = nse.get("/api/ipo-active-category", {"symbol": sym})
        cats = parse_categories(cat_payload) if cat_payload else {}
        if not cats and sym in previous:
            cats = previous[sym].get("categories", {})
        ipo["categories"] = cats

        # Lot size / price from the issue-detail payload, if missing.
        if not ipo["lotSize"] or not ipo["priceHigh"]:
            detail = nse.get("/api/ipo-detail", {"symbol": sym, "series": ipo["series"]})
            if detail:
                ipo["lotSize"] = ipo["lotSize"] or deep_find(detail, r"lot|minbid|marketlot|bidlot")
                if not ipo["priceHigh"]:
                    low, high = parse_price_band(deep_find_text(detail, r"price|band"))
                    ipo["priceLow"], ipo["priceHigh"] = low, high

        prev = previous.get(sym, {})
        for k in ("lotSize", "priceLow", "priceHigh"):
            if not ipo.get(k) and prev.get(k):
                ipo[k] = prev[k]
        ipo.update(overrides.get(sym, {}))   # manual corrections win
        ipo["updatedAt"] = now_iso
        if cats:
            append_history(sym, now_iso, cats)
        ipos.append(ipo)
        time.sleep(1)

    # Keep manual-only entries from overrides (e.g. an IPO NSE doesn't list).
    for sym, ov in overrides.items():
        if sym.startswith("_") or any(i["symbol"] == sym for i in ipos):
            continue
        if ov.get("name") and ov.get("categories"):
            ipos.append({"symbol": sym, **ov, "updatedAt": ov.get("updatedAt", now_iso)})

    # Keep recently closed IPOs (final numbers) for 10 days, until allotment/listing is done.
    cutoff = (now.date() - dt.timedelta(days=10)).isoformat()
    for sym, prev in previous.items():
        if prev.get("demo") or any(i["symbol"] == sym for i in ipos):
            continue
        if (prev.get("close") or "") >= cutoff:
            prev["status"] = "Closed"
            ipos.append(prev)

    out = {"updatedAt": now_iso, "source": "NSE consolidated bid details (nseindia.com)", "ipos": ipos}
    (DATA / "ipos.json").write_text(json.dumps(out, indent=1, ensure_ascii=False))
    print(f"Wrote {len(ipos)} IPOs at {now_iso}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
