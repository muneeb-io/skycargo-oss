"""PLACI / ACI security filing regimes with required data elements:
ICS2-EU (ENS, MRN), PACT-CA (CBSA pre-load), PLACI-UAE (GCAA), PRE-DICT-UK."""

REGIMES = {
    "ICS2-EU": {
        "authority": "EU (ICS2 / ENS)",
        "required": ["consignee_eori", "goods_description", "pieces", "gross_weight", "house_waybill"],
    },
    "PACT-CA": {
        "authority": "CBSA Canada (PACT)",
        "required": ["cargo_control_number", "shipper_name", "consignee_name", "goods_description"],
    },
    "PLACI-UAE": {
        "authority": "GCAA UAE",
        "required": ["house_waybill", "goods_description", "pieces", "gross_weight", "consignee_name"],
    },
    "PRE-DICT-UK": {
        "authority": "UK Home Office (pre-load)",
        "required": ["ucr", "goods_description", "pieces", "gross_weight"],
    },
}

DEST_REGIME = {
    "FRA": "ICS2-EU", "AMS": "ICS2-EU", "CDG": "ICS2-EU", "MAD": "ICS2-EU", "MXP": "ICS2-EU",
    "LHR": "PRE-DICT-UK", "MAN": "PRE-DICT-UK", "BHX": "PRE-DICT-UK",
    "YYZ": "PACT-CA", "YYC": "PACT-CA",
    "DXB": "PLACI-UAE", "AUH": "PLACI-UAE",
}


def validate_elements(regime: str, elements: dict):
    if regime not in REGIMES:
        raise ValueError(f"Unknown security filing regime {regime!r}")
    elements = elements or {}
    return [k for k in REGIMES[regime]["required"] if not str(elements.get(k) or "").strip()]


def required_regimes_for_destination(dest: str):
    r = DEST_REGIME.get(dest)
    return [r] if r else []
