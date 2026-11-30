"""Unit tests — CASS billing totals, CASS file text, ICH netting math."""
from app.services.billing import cass_file_text, cass_totals, ich_netting


def test_cass_totals_by_agent():
    rows = [
        {"agent": "Al Rayan", "weight": 100, "amount": 285.0},
        {"agent": "Al Rayan", "weight": 50, "amount": 142.5},
        {"agent": "SkyBridge", "weight": 80, "amount": 300.0},
    ]
    t = cass_totals(rows)
    assert t["Al Rayan"]["weight"] == 150
    assert t["Al Rayan"]["amount"] == 427.5
    assert t["SkyBridge"]["amount"] == 300.0


def test_cass_file_text_layout():
    txt = cass_file_text("4521", "Al Rayan Cargo", "2026-11",
                         [{"awb_no": "176-31000012", "weight": 100.0, "amount": 285.0, "charges": "PP"}])
    for frag in ("CASS", "4521", "Al Rayan Cargo", "2026-11", "176-31000012", "285.00"):
        assert frag in txt


def test_ich_netting_zero_sum():
    lines = ich_netting([
        {"carrier": "020", "owed_to_us": 500.0, "we_owe": 200.0},
        {"carrier": "618", "owed_to_us": 0.0, "we_owe": 300.0},
    ])
    by = {l["carrier"]: l for l in lines}
    assert by["020"]["net"] == 300.0
    assert by["618"]["net"] == -300.0
    assert round(sum(l["net"] for l in lines), 2) == 0.0
