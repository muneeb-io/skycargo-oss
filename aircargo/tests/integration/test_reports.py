"""Integration tests — reports engine: whitelisted names, CSV export, limits."""

REPORT_NAMES = ["bookings", "revenue", "stock_utilization", "pipeline", "dlv_performance", "compliance"]


def test_all_reports_exist(client, auth):
    for name in REPORT_NAMES:
        r = client.get(f"/reports/{name}", headers=auth())
        assert r.status_code == 200, name
        body = r.json()
        assert "rows" in body and "name" in body


def test_unknown_report_404(client, auth):
    assert client.get("/reports/does_not_exist", headers=auth()).status_code == 404


def test_csv_export(client, auth):
    r = client.get("/reports/export", params={"file": "bookings.csv"}, headers=auth())
    assert r.status_code == 200
    assert "text/csv" in r.headers["content-type"]
    assert "," in r.text


def test_limit_param(client, auth):
    r = client.get("/reports/bookings", params={"limit": 5}, headers=auth())
    assert r.status_code == 200
    assert len(r.json()["rows"]) <= 5


def test_sort_param_accepted(client, auth):
    r = client.get("/reports/bookings", params={"sort": "awb_no"}, headers=auth())
    assert r.status_code == 200
