"""Unit tests — Shipment state machine (BKD..DLV) and FSU message format."""
from datetime import datetime

import pytest

from app.services.fsm import (
    InvalidTransition,
    STATUSES,
    TRANSITIONS,
    can_transition,
    fsu_message,
)


def test_full_legal_chain():
    chain = ["BKD", "RCS", "MAN", "DEP", "ARR", "RCF", "NFD", "DLV"]
    for a, b in zip(chain, chain[1:]):
        assert can_transition(a, b), (a, b)


def test_foh_branch():
    assert can_transition("BKD", "FOH")
    assert can_transition("FOH", "RCS")


def test_illegal_skips_blocked():
    assert not can_transition("BKD", "DEP")
    assert not can_transition("RCS", "ARR")
    assert not can_transition("MAN", "RCS")  # no backwards


def test_terminal_state_locked():
    assert not can_transition("DLV", "DLV")
    assert not can_transition("DLV", "ARR")


def test_every_status_has_transition_map():
    for s in STATUSES:
        assert s in TRANSITIONS


def test_fsu_message_format():
    msg = fsu_message("176-12345675", "RCS", "DXB", datetime(2026, 11, 3, 10, 30))
    assert msg == "176-12345675RCS DXB 031126"


def test_invalid_transition_detected():
    # Router raises InvalidTransition when can_transition() is False.
    assert not can_transition("BKD", "DLV")
