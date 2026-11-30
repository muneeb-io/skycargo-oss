"""Unit tests — NOTOC data integrity (DGR notification to captain).
Backend-only note: the old HTML rendering service was removed; NOTOC data is
now verified through the API and the model layer."""
from fastapi.testclient import TestClient


def entries():
    return [
        {"uld_tag": "AKE99999EK", "un_no": "UN3480", "proper_shipping_name": "LITHIUM ION BATTERIES",
         "hazard_class": "9", "packaging_group": None, "quantity": 4, "packing_instruction": "PI965", "attn": None},
        {"uld_tag": "AKE12345EK", "un_no": "UN1263", "proper_shipping_name": "PAINT",
         "hazard_class": "3", "packaging_group": "II", "quantity": 12, "packing_instruction": "P001", "attn": "KEEP COOL"},
        {"uld_tag": "AMA77777EK", "un_no": "UN1098", "proper_shipping_name": "ALLYL ALCOHOL",
         "hazard_class": "6.1", "packaging_group": "I", "quantity": 2, "packing_instruction": None, "attn": None},
    ]


def test_notoc_api_contains_mandatory_fields(client: TestClient, auth):
    fl = client.get("/flights", params={"origin": "DXB", "destination": "LHE"},
                    headers=auth()).json()[0]
    for e in entries():
        r = client.post("/notoc", json={**e, "flight_id": fl["id"]}, headers=auth())
        assert r.status_code == 201, r.text
    got = client.get(f"/notoc/{fl['id']}", headers=auth()).json()
    flat = str(got)
    for frag in ("UN1263", "PAINT", "AKE12345EK", "KEEP COOL", "PI965", "UN3480"):
        assert frag in flat, frag


def test_notoc_sorted_by_hazard_class(client: TestClient, auth):
    fl = client.get("/flights", params={"origin": "DXB", "destination": "KHI"},
                    headers=auth()).json()[0]
    for e in entries():
        client.post("/notoc", json={**e, "flight_id": fl["id"]}, headers=auth())
    rows = client.get(f"/notoc/{fl['id']}", headers=auth()).json()
    classes = [r["hazard_class"] for r in rows]
    assert classes == sorted(classes, key=lambda c: float(c))
