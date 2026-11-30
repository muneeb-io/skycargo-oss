"""Rating Engine: chargeable weight (volumetric /6000), M/N/Q rates with the
IATA cheaper-breakpoint rule, and rating-up (CCA delta) support."""
import math

VOL_DIVISOR = 6000.0


def volumetric_kg(length_cm: float, width_cm: float, height_cm: float) -> float:
    return (float(length_cm) * float(width_cm) * float(height_cm)) / VOL_DIVISOR


def round_half_kg(x: float) -> float:
    return math.ceil(float(x) * 2) / 2.0


def chargeable_weight(lines):
    """Returns (chargeable_weight, gross_weight, volume_cm3)."""
    gross = sum(float(l["gross_weight"]) for l in lines)
    vol = 0.0
    for l in lines:
        if l.get("length_cm") and l.get("width_cm") and l.get("height_cm"):
            vol += float(l["length_cm"]) * float(l["width_cm"]) * float(l["height_cm"])
    cw = max(gross, vol / VOL_DIVISOR)
    return round_half_kg(cw), round(gross, 3), round(vol, 3)


def quote(lines, rules):
    """rules: {"M": float, "N": float, "Q": [(breakpoint, rate), ...]}."""
    cw, gross, vol = chargeable_weight(lines)
    pieces = sum(int(l["pieces"]) for l in lines)
    m = float(rules.get("M") or 0)
    n = float(rules.get("N") or 0)
    qs = [(float(bp), float(r)) for bp, r in rules.get("Q", [])]
    if cw <= 0:
        return {"chargeable_weight": 0.0, "gross_weight": gross, "volume_cm3": vol, "pieces": pieces,
                "rate_type": "MIN", "rated_weight": 0.0, "rate": round(m, 2), "total": round(m, 2)}
    cands = [("N", n * cw, cw, n)]
    for bp, r in qs:
        w = max(bp, cw)
        cands.append((f"Q{bp:g}", r * w, w, r))
    typ, amt, rated_w, rate = min(cands, key=lambda t: t[1])
    if amt < m:
        typ, amt, rated_w, rate = "MIN", m, cw, m
    return {"chargeable_weight": cw, "gross_weight": gross, "volume_cm3": vol, "pieces": pieces,
            "rate_type": typ, "rated_weight": round(rated_w, 3), "rate": round(rate, 4),
            "total": round(amt, 2)}


def rating_up_delta(old_quote: dict, new_quote: dict):
    """Rating-up: recomputation after SCC/commodity change; CCA needed on delta."""
    old_t = float(old_quote["total"])
    new_t = float(new_quote["total"])
    delta = round(new_t - old_t, 2)
    return {"old_total": old_t, "new_total": new_t, "delta": delta,
            "cca_required": abs(delta) > 0.009}
