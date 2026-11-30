"""Unit tests — AWB number per IATA Resolution 600a (Mod-7 check digit)."""
import random

import pytest

from app.services.awb_number import (
    KNOWN_AIRLINE_PREFIXES,
    build_awb_no,
    check_digit,
    is_valid_awb_no,
    parse_awb_no,
)


def test_iata_known_vector():
    # IATA worked example: 176 (Emirates) + 1234567 -> check digit 5
    assert check_digit(1234567) == 5
    assert build_awb_no("176", 1234567) == "176-12345675"


def test_check_digit_mod7_property():
    for s in random.sample(range(1000000, 9999999), 200):
        no = build_awb_no("176", s)
        assert is_valid_awb_no(no), no


def test_invalid_check_digit_rejected():
    assert not is_valid_awb_no("176-12345674")


def test_parse_roundtrip():
    p = parse_awb_no("176-12345675")
    assert p["prefix"] == "176"
    assert p["serial"] == 1234567
    assert p["check_digit"] == 5


def test_bad_format_rejected():
    assert not is_valid_awb_no("176-1234567")
    assert not is_valid_awb_no("EK-12345675")
    assert not is_valid_awb_no("176-123456755")
    assert not is_valid_awb_no("")


def test_unknown_prefix_rejected():
    with pytest.raises(ValueError):
        build_awb_no("000", 1234567)


def test_known_prefixes_include_expected_carriers():
    for p in ("176", "214", "020", "618", "125"):
        assert p in KNOWN_AIRLINE_PREFIXES
