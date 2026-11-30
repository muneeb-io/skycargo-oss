"""Lifecycle state machine for EDI dispatch (user spec point 6).

Stages:  BOOKING -> CONSOLIDATION -> MANIFEST -> TRANSIT -> DELIVERY
EXCEPTION is a side-state reachable from every stage and recoverable.

Two layers of protection:
  1. the operational FSU status machine (services/fsm.py) enforces the
     physical chain BKD->FOH->RCS->MAN->DEP->ARR->RCF->NFD->DLV;
  2. this lifecycle layer gates WHICH message types may be emitted at which
     stage — e.g. a manifest (FFM) can never be sent before the shipment has
     reached the MANIFEST stage, which itself requires RCS first.
     Stage skipping is rejected with an explicit error.

Duplicate protection: one outbound (type, status_code) pair per AWB — the
second FWB or a repeated FSU RCS is rejected by the caller using
already_sent().
"""
from app.services.fsm import TRANSITIONS  # operational status machine (single source of truth)

STAGES = ["BOOKING", "CONSOLIDATION", "MANIFEST", "TRANSIT", "DELIVERY", "EXCEPTION"]

# operational status -> lifecycle stage
STAGE_OF_STATUS = {
    "BKD": "BOOKING", "FOH": "BOOKING",
    "RCS": "CONSOLIDATION",
    "MAN": "MANIFEST",
    "DEP": "TRANSIT", "ARR": "TRANSIT", "RCF": "TRANSIT", "NFD": "TRANSIT",
    "DLV": "DELIVERY",
}

# which outbound message types are allowed per stage
# (FSU rides any stage: it CARRIES the status transition and is guarded by
#  the monotonic fsu_sequence_ok + the operational status machine instead)
ALLOWED_MESSAGES = {
    "BOOKING": {"FWB", "FHL", "FBL", "FMA"},
    "CONSOLIDATION": {"FHL", "FMA", "FNA", "FSU"},
    "MANIFEST": {"FFM", "FMA", "FNA", "FSU"},
    "TRANSIT": {"FSU", "FMA", "FNA", "FAD"},
    "DELIVERY": {"FSU", "FMA", "FNA"},
    "EXCEPTION": {"FNA", "FMA", "FSU"},
}

# message types that carry a shipment forward (advance the stage when sent)
ADVANCING = {"FWB": "BOOKING", "FHL": "CONSOLIDATION", "FFM": "MANIFEST",
             "FSU": None}  # FSU advances via its status code

# monotonic FSU sequence (subset that must arrive in this relative order)
FSU_ORDER = {"BKD": 0, "RCS": 1, "MAN": 2, "DEP": 3, "ARR": 4, "RCF": 5, "NFD": 6, "DLV": 7}


class LifecycleError(Exception):
    def __init__(self, code: str, detail: str):
        self.code, self.detail = code, detail
        super().__init__(detail)


def stage_of(operational_status: str) -> str:
    return STAGE_OF_STATUS.get(str(operational_status or "").upper(), "EXCEPTION")


def message_allowed(operational_status: str, message_type: str) -> None:
    """Raises LifecycleError if message_type cannot be emitted at this stage."""
    st = stage_of(operational_status)
    if message_type not in ALLOWED_MESSAGES[st]:
        raise LifecycleError(
            "STAGE_SKIPPING",
            f"{message_type} not allowed at stage {st} (status={operational_status}); "
            f"allowed: {sorted(ALLOWED_MESSAGES[st])}")


def fsu_sequence_ok(current_status: str, new_status: str) -> None:
    """Enforces monotonic FSU progression (no repeats, no backwards)."""
    cur, nxt = FSU_ORDER.get(current_status), FSU_ORDER.get(new_status)
    if nxt is None:
        return  # non-lane codes (DIS/DOC/...) ride along any stage
    if cur is not None and nxt <= cur:
        raise LifecycleError(
            "FSU_SEQUENCE", f"status {new_status} cannot follow {current_status}")
    # also verify the operational machine allows the physical transition
    if nxt is not None and cur is not None and new_status not in TRANSITIONS.get(current_status, set()):
        raise LifecycleError(
            "FSU_SEQUENCE",
            f"operational machine rejects {current_status} -> {new_status}")


def advance_on_message(message_type: str, status_code: str = None) -> str | None:
    """Returns the lifecycle stage this message moves the shipment to (or None)."""
    if message_type == "FSU" and status_code in FSU_ORDER:
        return stage_of(status_code)
    return ADVANCING.get(message_type)


def already_sent(existing_keys: set, message_type: str, status_code: str = None) -> None:
    """Duplicate guard: (type, status_code) must not repeat for one AWB."""
    key = (message_type, (status_code or "").upper())
    if key in existing_keys:
        raise LifecycleError("DUPLICATE_MESSAGE",
                             f"{message_type}{'/' + status_code if status_code else ''} "
                             f"was already sent for this AWB")
