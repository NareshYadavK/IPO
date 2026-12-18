import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
from fetch_ipo_data import parse_categories, classify, normalize_issue, parse_price_band

payload = {"dataList": [
  {"srNo": "1", "category": "Qualified Institutional Buyers(QIBs)", "noOfShareOffered": "24,00,000", "noOfSharesBid": "12,00,00,000", "noOfTotalMeant": "50.00"},
  {"srNo": "2", "category": "Non Institutional Investors", "noOfShareOffered": "18,00,000", "noOfSharesBid": "7,20,00,000", "noOfTotalMeant": "40.00"},
  {"srNo": "2(a)", "category": "Bid size of more than ten lakh", "noOfShareOffered": "12,00,000", "noOfSharesBid": "5,40,00,000", "noOfTotalMeant": "45"},
  {"srNo": "2(b)", "category": "Bid size of more than two lakh and upto ten lakh", "noOfShareOffered": "6,00,000", "noOfSharesBid": "1,80,00,000", "noOfTotalMeant": "30"},
  {"srNo": "3", "category": "Retail Individual Investors(RIIs)", "noOfShareOffered": "42,00,000", "noOfSharesBid": "6,30,00,000", "noOfTotalMeant": "15"},
  {"srNo": "4", "category": "Employees", "noOfShareOffered": "50,000", "noOfSharesBid": "1,50,000", "noOfTotalMeant": "3"},
  {"srNo": "", "category": "Total", "noOfShareOffered": "84,50,000", "noOfSharesBid": "25,51,50,000", "noOfTotalMeant": "30.2"},
], "updateTime": "18-Dec-2026 17:00:00"}
c = parse_categories(payload)
for k, v in c.items(): print(k, v)
assert set(c) == {"qib", "nii", "bnii", "snii", "retail", "employee", "total"}, set(c)
assert c["bnii"]["offered"] == 1200000 and c["retail"]["times"] == 15
for lbl, exp in [("NIIs (Bids above Rs.10 Lakh)", "bnii"), ("NIIs (Bids between Rs.2 Lakh to Rs.10 Lakh)", "snii"),
                 ("Individual Investors", "individual"), ("Anchor Investors", "anchor"), ("Shareholders", "shareholder"),
                 ("Market Maker", None), ("Big NII", "bnii"), ("Small NII", "snii")]:
    assert classify(lbl) == exp, (lbl, classify(lbl))
issue = {"symbol": "ABC", "companyName": "ABC Ltd", "series": "SME", "issueStartDate": "16-Dec-2026",
         "issueEndDate": "18-Dec-2026", "status": "Active", "issuePrice": "Rs.114 to Rs.120",
         "noOfSharesOffered": "24,20,000", "noOfsharesBid": "9,86,00,000", "noOfTime": "40.74"}
n = normalize_issue(issue); print(n)
assert n["type"] == "SME" and n["priceHigh"] == 120 and n["open"] == "2026-12-16"
print("PARSER OK")
