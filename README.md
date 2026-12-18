# IPO Allotment Odds

A static website (for GitHub Pages) that estimates your chance of getting an allotment in Indian IPOs. It uses live category-wise subscription data: QIB, NII/HNI, Small HNI (sNII), Big HNI (bNII), Retail, Employee, Shareholder, Policyholder and SME Individual Investor.

- **Live data:** a GitHub Actions job fetches NSE's consolidated bid details every 10 minutes during bidding hours and commits `data/ipos.json`. The page re-reads it every 60 seconds.
- **Manual mode:** you can paste the latest numbers from the NSE/BSE bid-details page, or analyse any IPO yourself. These numbers are saved only in your browser.
- **Calculator:** shows the chance per application, the chance across several PANs, the amount blocked, expected shares, expected listing gain (if you enter a GMP), a "what-if subscription rises" slider and a best-route comparison across categories.
- **No build step, no backend.** It is plain HTML, CSS and JS.

## Deploy (about 5 minutes)

1. Create a new **public** GitHub repository and upload everything in this folder, including the hidden `.github/` folder and the `.nojekyll` file. The easiest way is `git push`. The web uploader can skip hidden folders.
2. Go to **Settings → Pages**. Under *Build and deployment* choose **Deploy from a branch**, then branch `main`, folder `/ (root)`. Save.
3. Go to **Settings → Actions → General → Workflow permissions** and select **Read and write permissions**. Save. The data job needs this to commit `data/`.
4. Go to **Actions → Update IPO subscription data → Run workflow** to fetch data for the first time. This replaces the two sample IPOs with the real open issues.
5. Your site is live at `https://<your-user>.github.io/<repo>/`.

```bash
git init && git add . && git commit -m "IPO allotment odds"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

## How it works

```
GitHub Actions (cron, every 10 min, 09:30–18:00 IST, Mon–Fri)
   └─ scripts/fetch_ipo_data.py
        ├─ GET nseindia.com/api/ipo-current-issue        → open IPOs
        ├─ GET nseindia.com/api/ipo-active-category?symbol= → category-wise bids
        ├─ GET nseindia.com/api/ipo-detail (fallback)      → lot size / price band
        ├─ applies data/overrides.json
        └─ writes data/ipos.json + data/history/<SYMBOL>.json, commits
GitHub Pages
   └─ index.html + assets/app.js (UI) + assets/model.js (probability engine)
        polls data/ipos.json every 60 s
```

Closed IPOs stay on the site for 10 days with their final numbers, so you can check odds around allotment day.

## The model

For every lottery-style category (Retail, sNII, bNII, Shareholder, Employee, SME Individual):

```
max winners   = shares reserved ÷ minimum allotment
applications  = shares bid ÷ average application size   (or the actual count, if entered)
P(allotment)  = min(1, max winners ÷ applications)
P(any of n PANs) = 1 − (1 − P)^n
```

| Category | Valid application | Winner receives |
|---|---|---|
| Retail | 1 lot up to ₹2L | 1 lot |
| sNII | just above ₹2L to ₹10L | minimum sNII application |
| bNII | above ₹10L | minimum NII application (~₹2L), not ₹10L |
| QIB | — | proportionate (≈ 1 ÷ subscription) |
| SME Individual | exactly 2 lots | 2 lots |
| SME NII | more than 2 lots | estimated at the minimum (2 lots) |

If a category is not oversubscribed, the page shows a full allotment. If it is oversubscribed but every applicant can still get the minimum, the leftover shares are shared pro-rata.

The **assumptions** (average lots per retail application, and so on) only matter when the application count isn't published. You can tune them under *Assumptions* on the page or in `DEFAULT_ASSUMPTIONS` in `assets/model.js`.

## Fixing or adding data

`data/overrides.json` is keyed by NSE symbol. Its values override fetched values on every run:

```json
{
  "ABCLTD": { "lotSize": 35, "priceHigh": 420, "type": "MAINBOARD" },
  "XYZSME": { "name": "XYZ Ltd", "type": "SME", "lotSize": 1200, "priceHigh": 120,
              "close": "2026-12-22",
              "categories": { "individual": { "offered": 1200000, "bid": 48000000 },
                              "nii":        { "offered": 520000,  "bid": 15600000 } } }
}
```

An entry with `name` and `categories` that NSE doesn't list (for example a BSE-only SME issue) is added as its own IPO.

## Known limitations

- **NSE endpoints are unofficial.** They need browser-like headers and cookies, and they sometimes block cloud IP ranges such as GitHub's runners. If the job logs `Could not reach NSE`, it keeps the previous data and the site still works. Use manual mode, or run the script from your own machine or a server on a cron (`python scripts/fetch_ipo_data.py && git commit -am data && git push`).
- Field names in NSE's JSON change from time to time. The parser matches fields by pattern (see `classify()` and `parse_categories()`), and the tests in `tests/` show the response shapes it expects.
- GitHub can delay scheduled runs by several minutes. It also pauses scheduled workflows in repositories with no activity for 60 days.
- Subscription numbers during bidding are provisional. Rejected bids (UPI mandate not approved, duplicates) usually make the real odds slightly better.
- This is an educational estimate, not investment advice.

## Tests

```bash
node tests/test_model.js      # probability engine
python3 tests/test_parser.py  # NSE response parser on sample payloads
python3 -m http.server        # preview at http://localhost:8000
```
