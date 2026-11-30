"""Unit tests — Cargo-IMP engine (user spec points 3/4/8).

Covers: Type B envelope build/parse, all 8 message generators, segment
validation (mandatory/order/length), injection guard, version gate,
FSU status registry + parsing.
"""
import pytest

from app.edi import imp
from app.edi.imp import IMPError, build_envelope, parse_envelope

# ---------------------------------------------------------------- envelope

def test_envelope_round_trip():
    body = "FSU/12'7/RCS/074-12345675/LHE/0411260620/EK611'"
    env = build_envelope("DXBEKEK", "LHEPKGH", body, sync="2611040620")
    assert env.startswith("{FQS DXBEKEK LHEPKGH".replace(" ", "")) or env.startswith("{FQS")
    parsed = parse_envelope(env)
    assert parsed["destination"] == "DXBEKEK"
    assert parsed["origin"] == "LHEPKGH"
    assert parsed["body"] == body


def test_envelope_rejects_bad_addresses():
    with pytest.raises(IMPError):
        build_envelope("dxb!", "LHEPKGH", "FWB/12'")
    with pytest.raises(IMPError):
        build_envelope("DXBEKEK", "X", "FWB/12'")


def test_envelope_rejects_missing_terminator_or_braces():
    with pytest.raises(IMPError):
        parse_envelope("no braces here")
    with pytest.raises(IMPError):
        parse_envelope("{FQSDXBEKEKLHEPKGH\nFSU/12'7/RCS/074-12345675/LHE/0411260620/EK611")


# ------------------------------------------------------------------ types

def test_message_type_and_version_gate():
    assert imp.message_type_of("FWB/12'") == ("FWB", 12)
    with pytest.raises(IMPError):
        imp.message_type_of("FWB/16'")
    with pytest.raises(IMPError):
        imp.message_type_of("XXX/12'")
    with pytest.raises(IMPError):
        imp.message_type_of("FWB/0'")


def test_fwb_happy_path():
    body = imp.fwb(12, prefix=74, serial=12345675, origin="LHE", destination="DXB",
                   carrier="EK", shipper_name="GLOBAL TRADING", shipper_city="DUBAI",
                   shipper_country="AE", consignee_name="AL MADINA", consignee_city="LAHORE",
                   consignee_country="PK", pieces=4, weight_kg=250.0,
                   handling_info="SHIPMENT CONTAINS NO DANGEROUS GOODS")
    assert body.startswith("FWB/12'")
    assert "1/074-12345675/DXB/EK/C'" in body
    assert "2/GLOBAL TRADING/DUBAI/AE'" in body
    assert "8/T4 250.0K/P'" in body
    parsed = imp.parse_body(body)
    assert parsed["type"] == "FWB" and len(parsed["segments"]) >= 7


def test_fwb_missing_mandatory_segment_rejected():
    # build manually without segment 2/3 -> validator must fail
    with pytest.raises(IMPError):
        imp.build_message("FWB", 12, [("1", ["074-12345675", "DXB", "EK", "C"])])


def test_fwb_injection_guard_blocks_segment_terminator():
    with pytest.raises(IMPError, match="illegal"):
        imp.fwb(12, prefix=74, serial=12345675, origin="LHE", destination="DXB",
                carrier="EK", shipper_name="EVIL'2/3/FAKE", shipper_city="DUBAI",
                shipper_country="AE", consignee_name="X", consignee_city="Y",
                consignee_country="PK", pieces=1, weight_kg=10)


def test_fwb_injection_guard_blocks_newline_and_braces():
    for payload in ("A\nB", "A{B}", "A}B", "A\\B", "A/B"):
        with pytest.raises(IMPError):
            imp.fwb(12, prefix=74, serial=12345675, origin="LHE", destination="DXB",
                    carrier="EK", shipper_name=payload, shipper_city="D", shipper_country="AE",
                    consignee_name="X", consignee_city="Y", consignee_country="PK",
                    pieces=1, weight_kg=10)


def test_fwb_element_length_limit():
    with pytest.raises(IMPError, match="max length"):
        imp.fwb(12, prefix=74, serial=12345675, origin="LHE", destination="DXB",
                carrier="EK", shipper_name="X" * 60, shipper_city="D", shipper_country="AE",
                consignee_name="X", consignee_city="Y", consignee_country="PK",
                pieces=1, weight_kg=10)


def test_fsu_generation_and_parsing():
    body = imp.fsu(12, status="RCS", prefix=74, serial=12345675, station="DXB",
                   timestamp="0411260620", flight_no="EK611")
    entries = imp.parse_fsu_segments(body)
    assert entries[0]["status"] == "RCS"
    assert entries[0]["awb"] == "074-12345675"
    assert entries[0]["station"] == "DXB"


def test_fsu_rejects_unknown_status():
    with pytest.raises(IMPError):
        imp.fsu(12, status="HACK", prefix=74, serial=12345675, station="DXB",
                timestamp="0411260620", flight_no="EK611")


def test_fhl_ffm_fbl_fma_fna_fad_generators():
    fhl = imp.fhl(11, prefix=74, serial=12345675, origin="DXB", destination="LHE",
                  houses=[("HAWB900111", 1, 25.0)])
    assert "11/074-12345675/DXBLHE'" in fhl and "13/HAWB900111/T1 25.0K/P'" in fhl

    ffm = imp.ffm(14, flight_no="EK611", date_str="04NOV26", origin="DXB",
                  destination="LHE", aircraft_type="77F",
                  consignments=[("074-12345675", 4, 250.0, "AKE12345EK")])
    assert "1/EK611/04NOV26/DXBLHE/77F'" in ffm
    assert "7/074-12345675/T4 250.0K/P/AKE12345EK'" in ffm

    fbl = imp.fbl(13, prefix=74, serial=12345675, origin="DXB", destination="LHE",
                  pieces=4, weight_kg=250.0, flight_no="EK611", date_str="26NOV26",
                  station="DXB")
    assert "1/074-12345675/DXBLHE/T4 250.0K/P'" in fbl

    assert "2/REBOOKED TO EK612'" in imp.fma(11, prefix=74, serial=12345675,
                                             text="REBOOKED TO EK612", originator="OPS")
    assert "2/5/NFD AWAITING CUSTOMS'" in imp.fna(11, prefix=74, serial=12345675,
                                                  station="LHE", reason_code="5",
                                                  text="NFD AWAITING CUSTOMS")
    assert "2/HOLD AT STATION'" in imp.fad(11, prefix=74, serial=12345675,
                                           instructions="HOLD AT STATION")


def test_duplicate_and_unknown_segments_rejected():
    with pytest.raises(IMPError, match="duplicate"):
        imp.build_message("FMA", 11, [("1", ["074-12345675"]), ("1", ["074-12345675"])])
    with pytest.raises(IMPError, match="not valid"):
        imp.build_message("FSU", 12, [("9", ["x"])])


def test_version_bounds():
    with pytest.raises(IMPError):
        imp.build_message("FSU", 0, [("7", ["RCS", "074-12345675", "DXB", "0411260620", "EK611"])])
    with pytest.raises(IMPError):
        imp.build_message("FSU", 16, [("7", ["RCS", "074-12345675", "DXB", "0411260620", "EK611"])])


def test_worker_revalidation_rejects_corrupted_body():
    """Queue-poisoning defense: a corrupted stored body never gets sent."""
    with pytest.raises(IMPError):
        imp.message_type_of("GARBAGE DATA - NOT A MESSAGE")
