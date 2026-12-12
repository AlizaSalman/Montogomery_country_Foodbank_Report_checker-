"""Makes samples/practice_october_reports_MADE_UP.csv.

The food bank's sample data has only November, so the checks that compare months have nothing
to work on. This invents an October from November's numbers and plants four patterns on purpose:
  P-024  October identical to November            P-044  November is October raised 10%
  P-006  October three and a half times smaller   P-036  October twice as large
Everything else moves by a random few percent.  Run: python3 tests/make_practice_october.py
"""
import csv, pathlib, random
random.seed(10)
S = pathlib.Path(__file__).resolve().parent.parent / "samples"
AGES = ["age_0_17", "age_18_64", "age_65_plus"]
ETHS = ["eth_black", "eth_hispanic", "eth_white", "eth_asian", "eth_other"]
BAD = {"P-014", "P-030", "P-046", "P-049", "P-058", "P-060", "P-063", "P-086", "P-091"}  # November has a mistake
rows = list(csv.DictReader(open(S / "p4a_partner_reports_nov.csv")))
out, seen = [], set()
for r in rows:
    p = r["partner_id"]
    if p in seen or p in BAD:
        continue
    seen.add(p)
    o = dict(r, report_id="R29" + r["report_id"][3:], reporting_month="2026-10", submitted_on="2026-11-03", meals_served="")
    if o["date_of_distribution"]:
        o["date_of_distribution"] = "2026-10-" + o["date_of_distribution"][-2:]
    fields = ["total_households", "total_individuals", "veterans"] + AGES + ETHS
    if p == "P-024":
        pass
    elif p in ("P-044", "P-006", "P-036"):
        k = {"P-044": 1 / 1.1, "P-006": 1 / 3.5, "P-036": 2.1}[p]
        for f in fields:
            o[f] = round(int(r[f]) * k * (1 if p == "P-044" else random.uniform(.97, 1.03)))
    else:
        for f in fields:
            if int(r[f]):
                o[f] = max(1, round(int(r[f]) * random.uniform(.88, 1.1)))
    if p != "P-024":
        one_each = r["total_households"] == r["total_individuals"]
        o["total_individuals"] = sum(int(o[f]) for f in AGES)
        if one_each:
            o["total_households"] = o["total_individuals"]
        o["eth_white"] = 0
        o["eth_white"] = o["total_individuals"] - sum(int(o[f]) for f in ETHS)
    out.append(o)
with open(S / "practice_october_reports_MADE_UP.csv", "w", newline="") as f:
    w = csv.DictWriter(f, rows[0].keys(), lineterminator="\n"); w.writeheader(); w.writerows(out)
print(len(out), "rows")
