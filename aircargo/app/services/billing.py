"""Billing: CASS agent billing files, ICH netting statements, non-CASS invoices."""


def cass_totals(rows):
    out = {}
    for r in rows:
        a = out.setdefault(r["agent"], {"weight": 0.0, "amount": 0.0, "count": 0})
        a["weight"] = round(a["weight"] + float(r["weight"]), 3)
        a["amount"] = round(a["amount"] + float(r["amount"]), 2)
        a["count"] += 1
    return out


def cass_file_text(cass_code: str, agent_name: str, period: str, invoices: list) -> str:
    lines = [
        "CASS BILLING FILE",
        f"PERIOD {period}",
        f"AGENT {cass_code}  {agent_name}",
        "-" * 64,
        f"{'AWB NO':<16}{'WEIGHT KG':>12}{'AMOUNT':>12}  CHG",
    ]
    total = 0.0
    for inv in invoices:
        lines.append(
            f"{inv['awb_no']:<16}{float(inv['weight']):>12.1f}{float(inv['amount']):>12.2f}  {inv.get('charges', 'PP')}"
        )
        total += float(inv["amount"])
    lines.append("-" * 64)
    lines.append(f"{'TOTAL':<16}{'':>12}{total:>12.2f}")
    return "\n".join(lines)


def ich_netting(partner_balances: list):
    """ICH clearing: net per partner carrier = owed_to_us - we_owe."""
    return [
        {
            "carrier": p["carrier"],
            "owed_to_us": round(float(p["owed_to_us"]), 2),
            "we_owe": round(float(p["we_owe"]), 2),
            "net": round(float(p["owed_to_us"]) - float(p["we_owe"]), 2),
        }
        for p in partner_balances
    ]
