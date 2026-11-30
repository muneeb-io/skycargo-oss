"""Unit tests — Rating Engine (M/N/Q rates, volumetric /6000, rating-up)."""
from app.services.rating import chargeable_weight, quote, round_half_kg, volumetric_kg


def L(pieces, gw, dims=None):
    d = {"pieces": pieces, "gross_weight": gw}
    if dims:
        d.update(length_cm=dims[0], width_cm=dims[1], height_cm=dims[2])
    return d


def test_volumetric_divisor_6000():
    assert volumetric_kg(120, 80, 60) == 96.0


def test_chargeable_is_max_gross_vs_volume():
    cw, gross, vol = chargeable_weight([L(2, 100, (120, 80, 60))])
    assert gross == 100
    assert vol == 576000
    assert cw == 100.0


def test_volume_heavier_than_gross():
    cw, _, _ = chargeable_weight([L(1, 50, (100, 100, 100))])  # 1_000_000/6000 = 166.67
    assert cw == 167.0


def test_round_up_half_kg():
    assert round_half_kg(100.1) == 100.5
    assert round_half_kg(100.0) == 100.0
    assert round_half_kg(100.4) == 100.5


def test_minimum_charge_applies():
    q = quote([L(1, 5)], {"M": 120.0, "N": 3.5, "Q": []})
    assert q["total"] == 120.0
    assert q["rate_type"] == "MIN"


def test_normal_rate():
    q = quote([L(1, 100)], {"M": 120.0, "N": 3.5, "Q": []})
    assert q["total"] == 350.0
    assert q["rate_type"] == "N"


def test_breakpoint_cheaper_rule():
    # 40 kg @ N=5.00 -> 200; rate at Q45 x 45 kg -> 135 (IATA cheaper-breakpoint rule)
    q = quote([L(1, 40)], {"M": 40.0, "N": 5.0, "Q": [(45, 3.0)]})
    assert q["total"] == 135.0
    assert q["rate_type"] == "Q45"


def test_q_at_higher_breakpoint_uses_breakpoint_weight():
    q = quote([L(1, 100)], {"M": 40.0, "N": 3.5, "Q": [(300, 0.9)]})
    assert q["total"] == 300 * 0.9
    assert q["rated_weight"] == 300


def test_rating_up_delta():
    from app.services.rating import rating_up_delta

    old = {"total": 350.0, "chargeable_weight": 100.0}
    new = {"total": 412.5, "chargeable_weight": 117.5}
    d = rating_up_delta(old, new)
    assert d["delta"] == 62.5
    assert d["cca_required"] is True
