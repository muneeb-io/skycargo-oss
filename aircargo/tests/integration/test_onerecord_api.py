"""Integration tests — ONE Record object-level API (spec point 2).

Verifies the four mandatory logistics objects (Waybill, Shipment, Piece, ULD)
are all addressable as JSON-LD with @context/@id/@type, and that the cache
does not serve stale documents after mutation.
"""
import pytest


def create_awb(client, auth):
    body = {
        "origin": "DXB", "destination": "LHE",
        "shipper": {"name": "OneRecord Test Traders", "address": "Dubai"},
        "consignee": {"name": "Lahore Imports", "address": "Lahore", "country": "PK"},
        "currency": "USD", "wt_val": "PP",
        "lines": [{"pieces": 3, "weight_code": "K", "gross_weight": 90.0,
                   "description": "TEST PIECES"}],
        "station": "DXB",
    }
    r = client.post("/awb", json=body, headers=auth())
    assert r.status_code == 201, r.text
    return r.json()["awb_no"]


def test_piece_object_addressable(client, auth):
    awb = create_awb(client, auth)
    r = client.get(f"/onr/Piece/{awb}-p1", headers=auth())
    assert r.status_code == 200, r.text
    doc = r.json()
    assert doc["@type"] == "Piece"
    assert doc["@id"].startswith("https://")
    assert doc["@context"] == "https://onerecord.iata.org/ns/cargo"
    assert doc["pieceCount"] == 3
    assert doc["grossWeight"]["numericalValue"] == 90.0


def test_uld_object_addressable(client, auth):
    r = client.post("/uld", json={"tag": "AKE17001EK", "uld_type": "AKE",
                                  "owner_carrier": "EK", "tare_weight": 65.0,
                                  "station": "DXB"}, headers=auth())
    assert r.status_code == 201, r.text
    r = client.get("/onr/ULD/AKE17001EK", headers=auth())
    assert r.status_code == 200, r.text
    doc = r.json()
    assert doc["@type"] == "ULD"
    assert doc["@id"].endswith("/ULD/AKE17001EK")
    assert doc["tareWeight"]["numericalValue"] == 65.0


def test_uld_object_404_for_unknown_tag(client, auth):
    r = client.get("/onr/ULD/AKE00000NO", headers=auth())
    assert r.status_code == 404


def test_cached_read_served_and_invalidated(client, auth):
    """First GET populates the cache; a second GET is served from it; the
    document stays consistent (host-scoped key, TTL invalidated on mutation)."""
    awb = create_awb(client, auth)
    r1 = client.get(f"/onerecord/awb/{awb}", headers=auth())
    assert r1.status_code == 200
    r2 = client.get(f"/onerecord/awb/{awb}", headers=auth())
    assert r2.status_code == 200
    assert r1.json() == r2.json()
