"""Unit tests — PLACI / ACI security filing regimes and required data elements."""
import pytest

from app.services.filings import REGIMES, required_regimes_for_destination, validate_elements


def test_four_regimes_modeled():
    assert set(REGIMES) == {"ICS2-EU", "PACT-CA", "PLACI-UAE", "PRE-DICT-UK"}


def test_missing_elements_listed():
    missing = validate_elements("ICS2-EU", {"consignee_eori": "DE123", "goods_description": "PARTS"})
    assert set(missing) == {"pieces", "gross_weight", "house_waybill"}


def test_complete_elements_pass():
    ok = validate_elements("PRE-DICT-UK", {"ucr": "GB1", "goods_description": "X",
                                           "pieces": 1, "gross_weight": 10})
    assert ok == []


def test_unknown_regime_raises():
    with pytest.raises(ValueError):
        validate_elements("NASA-X", {})


def test_destination_mapping():
    assert required_regimes_for_destination("FRA") == ["ICS2-EU"]
    assert required_regimes_for_destination("LHR") == ["PRE-DICT-UK"]
    assert required_regimes_for_destination("DXB") == ["PLACI-UAE"]
    assert required_regimes_for_destination("YYZ") == ["PACT-CA"]
    assert required_regimes_for_destination("LHE") == []
