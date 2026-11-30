# SkyCargo Express — Deliverables

| File | What it is |
| --- | --- |
| `print-sample-awb-600a.pdf` | Printed IATA Air Waybill (Resolution 600a) — the exact document the app's print engine produces, all 12 numbered boxes (1A/1B … 30), NVD/NVV, HS code, charge summary, signature blocks. |
| `print-sample-awb-600a.html` | Same document as HTML — open in any browser and hit Ctrl/Cmd+P. |
| `print-sample-piece-labels.pdf` | Piece label sheet (AWB barcode strip, route, pieces, HS, handling). |
| `print-sample-piece-labels.html` | Same labels as HTML. |

Printed from live data of AWB `555-45600155` (LHE → JED, SQX101, status DLV)
via `POST /api/print-log` — every print is audited in the system.

Other document types printable from the UI (same engine): Cargo Manifest,
House Manifest, NOTOC (DGR), CCA, Delivery Order, Stock Report, CASS File,
ICH Statement, PLACI Filing Receipt, generic Reports.
