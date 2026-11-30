"""Integration tests — full lifecycle over HTTP: AWB issue → rating → booking
→ filings gate → FSU transitions → prints → ONE Record → billing → audit."""
import json
import re

import pytest


@pytest.fixture()
def dxb_range(client, auth):
    r = client.get("/stock/ranges", params={"station": "DXB"}, headers=auth())
    assert r.status_code == 200, r.text
    rows = r.json()
    assert rows
    return rows[0]


def make_awb_body(**over):
    body = {
        "origin": "DXB",
        "destination": "LHE",
        "shipper": {"name": "Gulf Test Trading", "address": "Warehouse 9, Al Quoz, Dubai", "account": "SH-771"},
        "consignee": {"name": "Lahore Imports Ltd", "address": "12-B Gulberg III, Lahore", "country": "PK",
                      "phone": "+92-42-111-222", "account": "CN-220"},
        "agent": {"name": "Al Rayan Cargo", "city": "Dubai", "iata_code": "12345678", "account": "AG-9"},
        "requested_routing": "DXB LHE",
        "accounting_information": "FULL PREPAID - CASH",
        "currency": "USD",
        "charges_code": "",
        "wt_val": "PP",
        "other_charges_pp": "AWC 25.00",
        "declared_value_carriage": "NVD",
        "declared_value_customs": "NVD",
        "handling_information": "KEEP COOL",
        "execution_date": "2026-11-03",
        "lines": [{"pieces": 2, "weight_code": "K", "gross_weight": 100.0,
                   "description": "AIRCRAFT SPARE PARTS", "hs_code": "8803",
                   "length_cm": 120, "width_cm": 80, "height_cm": 60}],
        "routing": [{"to": "LHE", "by": "EK"}],
    }
    body.update(over)
    return body


def create_awb(client, auth, station="DXB", **over):
    body = make_awb_body(**over)
    body["station"] = station
    r = client.post("/awb", json=body, headers=auth())
    assert r.status_code == 201, r.text
    return r.json()


def test_awb_issue_assigns_mod7_check_digit_and_decrements_stock(client, auth, dxb_range):
    before = dxb_range["next_serial"]
    out = create_awb(client, auth)
    assert out["awb_no"].startswith("176-")
    serial = int(out["awb_no"][4:11])
    assert int(out["awb_no"][11]) == serial % 7
    assert out["chargeable_weight"] == 100.0
    after = client.get("/stock/ranges", params={"station": "DXB"}, headers=auth()).json()[0]
    assert after["next_serial"] == before + 1


def test_full_lifecycle_to_delivery(client, auth):
    out = create_awb(client, auth)
    no = out["awb_no"]
    fl = client.get("/flights", params={"origin": "DXB", "destination": "LHE"}, headers=auth()).json()[0]
    assert client.post(f"/flights/{fl['id']}/book", json={"awb_no": no}, headers=auth()).status_code == 200
    for st in ["RCS", "MAN", "DEP", "ARR", "RCF", "NFD"]:
        r = client.post(f"/shipments/{no}/transition",
                        json={"to": st, "station": "DXB" if st in ("RCS", "MAN", "DEP") else "LHE"},
                        headers=auth())
        assert r.status_code == 200, (st, r.text)
    r = client.post(f"/shipments/{no}/transition",
                    json={"to": "DLV", "station": "LHE", "pod_name": "Ali Raza (Receiver)"},
                    headers=auth())
    assert r.status_code == 200, r.text
    ship = client.get(f"/shipments/{no}", headers=auth()).json()
    assert ship["status"] == "DLV"
    assert [e["status"] for e in ship["events"]] == ["BKD", "RCS", "MAN", "DEP", "ARR", "RCF", "NFD", "DLV"]
    fsu = client.get(f"/shipments/{no}/fsu", headers=auth()).text
    assert no in fsu and "DLV" in fsu


def test_invalid_transition_rejected(client, auth):
    no = create_awb(client, auth)["awb_no"]
    r = client.post(f"/shipments/{no}/transition", json={"to": "DLV", "station": "DXB"}, headers=auth())
    assert r.status_code == 409


def test_placi_gate_blocks_departure_until_cleared(client, auth):
    out = create_awb(client, auth, destination="FRA")
    no = out["awb_no"]
    fl = client.get("/flights", params={"origin": "DXB", "destination": "FRA"}, headers=auth()).json()[0]
    client.post(f"/flights/{fl['id']}/book", json={"awb_no": no}, headers=auth())
    for st in ["RCS", "MAN"]:
        assert client.post(f"/shipments/{no}/transition", json={"to": st, "station": "DXB"}, headers=auth()).status_code == 200
    r = client.post(f"/shipments/{no}/transition", json={"to": "DEP", "station": "DXB"}, headers=auth())
    assert r.status_code == 409
    assert "ICS2-EU" in r.json()["detail"]
    # incomplete filing rejected with missing elements
    bad = client.post("/filings", json={"awb_no": no, "regime": "ICS2-EU",
                                        "elements": {"consignee_eori": "DE123"}}, headers=auth())
    assert bad.status_code == 422
    ok = client.post("/filings", json={"awb_no": no, "regime": "ICS2-EU", "elements": {
        "consignee_eori": "DE123", "goods_description": "PARTS", "pieces": 2,
        "gross_weight": 100, "house_waybill": no}}, headers=auth())
    assert ok.status_code == 201
    fid = ok.json()["id"]
    clr = client.post(f"/filings/{fid}/response", json={"status": "CLEARED", "mrn": "22MRCDB1234"},
                      headers=auth())
    assert clr.status_code == 200
    dep = client.post(f"/shipments/{no}/transition", json={"to": "DEP", "station": "DXB"}, headers=auth())
    assert dep.status_code == 200


def test_backend_only_no_print_or_static_surfaces(client, auth):
    """Frontend removal guarantee: HTML print/UI endpoints no longer exist."""
    no = create_awb(client, auth)["awb_no"]
    for path in (f"/print/awb/{no}", "/print/manifest/1", "/print/notoc/1",
                 "/", "/static/index.html"):
        r = client.get(path, headers=auth())
        assert r.status_code == 404, path
        assert "text/html" not in r.headers.get("content-type", "")


def test_message_log_records_lifecycle_fsus(client, auth):
    """Every transition auto-emits an FSU through the EDI pipeline (immutable log)."""
    no = create_awb(client, auth)["awb_no"]
    fl = client.get("/flights", params={"origin": "DXB", "destination": "LHE"},
                    headers=auth()).json()[0]
    client.post(f"/flights/{fl['id']}/book", json={"awb_no": no}, headers=auth())
    client.post(f"/shipments/{no}/transition", json={"to": "RCS", "station": "DXB"}, headers=auth())
    r = client.get("/edi/messages", params={"awb_no": no, "direction": "OUT"}, headers=auth())
    assert r.status_code == 200
    types = {m["type"] for m in r.json()}
    assert "FBL" in types and "FSU" in types
    fsu = next(m for m in r.json() if m["type"] == "FSU")
    assert fsu["status_code"] == "RCS" and fsu["mode"] == "TEST"


def test_one_record_endpoint_returns_jsonld(client, auth):
    no = create_awb(client, auth)["awb_no"]
    client.post(f"/shipments/{no}/transition", json={"to": "RCS", "station": "DXB"}, headers=auth())
    r = client.get(f"/onerecord/awb/{no}", headers=auth())
    assert r.status_code == 200
    doc = r.json()
    assert doc["@context"] == "https://onerecord.iata.org/ns/cargo"
    assert doc["@type"] == "Waybill"
    assert doc["@id"].startswith("https://")
    assert doc["waybillNumber"] == no
    # all three document forms
    flat = client.get(f"/onerecord/awb/{no}", params={"form": "flattened"}, headers=auth()).json()
    assert "@graph" in flat and any(o["@type"] == "Shipment" for o in flat["@graph"])
    exp = client.get(f"/onerecord/awb/{no}", params={"form": "expanded"}, headers=auth()).json()
    assert exp["@type"].endswith("#Waybill")  # expanded: type as full IRI


def test_reports_and_billing(client, auth):
    out = create_awb(client, auth)
    for name in ["bookings", "revenue", "stock_utilization", "pipeline", "dlv_performance", "compliance"]:
        r = client.get(f"/reports/{name}", headers=auth())
        assert r.status_code == 200, name
        assert "rows" in r.json()
    assert out["awb_no"] in json.dumps(client.get("/reports/bookings", headers=auth()).json())
    csv = client.get("/reports/export", params={"file": "bookings.csv"}, headers=auth())
    assert csv.status_code == 200 and "text/csv" in csv.headers["content-type"]
    period = "2026-11"
    gen = client.post("/billing/cass/generate", json={"period": period}, headers=auth())
    assert gen.status_code == 200 and gen.json()["agents"] >= 1
    agent_id = gen.json()["first_agent_id"]
    f = client.get(f"/billing/cass/{agent_id}/file", headers=auth())
    assert f.status_code == 200 and "CASS" in f.text
    ich = client.post("/billing/ich/generate", json={"period": period}, headers=auth())
    assert ich.status_code == 200 and "net_total" in ich.json()


def test_audit_chain_verifies_after_lifecycle(client, auth):
    create_awb(client, auth)
    r = client.get("/audit/verify", headers=auth())
    assert r.status_code == 200
    assert r.json()["valid"] is True
    assert r.json()["entries"] > 0


def test_awb_edit_requires_lock_and_audits(client, auth):
    no = create_awb(client, auth)["awb_no"]
    r = client.put(f"/awb/{no}", json={"handling_information": "KEEP COOL - DO NOT TILT"},
                   headers=auth())
    assert r.status_code == 409
    lk = client.post("/locks/acquire", json={"resource_type": "AWB", "resource_id": no}, headers=auth())
    assert lk.status_code == 200
    token = lk.json()["lock_token"]
    r2 = client.put(f"/awb/{no}", json={"handling_information": "KEEP COOL - DO NOT TILT"},
                    headers={**auth(), "X-Edit-Lock": token})
    assert r2.status_code == 200
    assert r2.json()["version"] == 2
    got = client.get(f"/awb/{no}", headers=auth()).json()
    assert got["handling_information"] == "KEEP COOL - DO NOT TILT"


def test_rating_quote_and_rerate(client, auth):
    r = client.post("/rating/quote", json={
        "origin": "DXB", "destination": "LHE", "currency": "USD",
        "lines": [{"pieces": 1, "gross_weight": 40, "length_cm": 50, "width_cm": 50, "height_cm": 50}]},
        headers=auth())
    assert r.status_code == 200
    body = r.json()
    assert body["rate_type"] in ("N", "Q45", "Q100", "Q300", "Q500", "MIN")
    no = create_awb(client, auth)["awb_no"]
    rr = client.post(f"/awb/{no}/rerate", headers=auth())
    assert rr.status_code == 200
    assert "delta" in rr.json()
