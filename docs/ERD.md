# Entity-Relationship Diagram (textual)

## Overview

```
┌─────────────┐        ┌──────────────┐        ┌─────────────┐
│  Airport    │        │ AircraftType │        │ Participant │
│  iata(PK)   │        │ code(PK)     │        │ code(PK)    │
└─────────────┘        └──────┬───────┘        └──────┬──────┘
                              │ code ref              │
┌─────────────┐  aircraft    ┌┴──────────────┐  agent  ┌┴───────────┐
│  Schedule   ├─────────────▶│    Flight     │◀────────┤  Booking   │
│ flightNo    │  expands to  │ flightNo+std  │ bookings│ reference  │
│ daysOfWeek  │              │ maxPayloadKg  │         │ status     │
└─────────────┘              └──────┬────────┘         └─────┬──────┘
                                    │ flightId               │ awbId (1:1)
                     ┌──────────────┼──────────────┐         │
                     ▼              ▼              ▼         ▼
              ┌────────────┐ ┌───────────┐ ┌──────────┐ ┌─────────┐
              │UldAssignmt │ │  Notoc    │ │ Manifest │ │   Awb   │
              │ uld+flight │ │ DGR items │ │ document │ │ number  │
              └─────┬──────┘ └───────────┘ └──────────┘ └────┬────┘
                    │ uldId                            ┌─────┴──────────┐
                    ▼                                  │                │
              ┌────────────┐                    ┌──────▼─────┐   ┌──────▼──────┐
              │    Uld     │                    │ShipmentEvnt│   │  HouseAwb   │
              │ code, type │                    │ FSU status │   │ HAWB number │
              └────────────┘                    └────────────┘   └─────────────┘
```

## Relationships (Prisma schema)

| Parent | Child | Cardinality | FK | Notes |
|---|---|---|---|---|
| Participant | User | 1:N | `User.participantId` | agent sub-users, RBAC roles |
| Participant | Booking | 1:N | `Booking.participantId` | agent's reservations |
| Participant | Awb | 1:N | `Awb.agentId` | issuing agent |
| Participant | ContractRate | 1:N | `ContractRate.participantId` | private tariff |
| Participant | Allotment | 1:N | `Allotment.participantId` | capacity allotment |
| Schedule | Flight | 1:N | `Flight.scheduleId` | SSIM materialization |
| Flight | Booking | 1:N | `Booking.flightId` | manifested load |
| Flight | UldAssignment | 1:N | `UldAssignment.flightId` | load plan |
| Flight | Notoc | 1:N | `Notoc.flightId` | generated DGR docs |
| Flight | Manifest | 1:N | `Manifest.flightId` | stored manifests |
| Uld | UldAssignment | 1:N | `UldAssignment.uldId` | ULD movement history |
| Awb | UldAssignment | 1:N | `UldAssignment.awbId` | which ULD carries which AWB |
| Booking | Awb | 1:1 | `Booking.awbId` (unique) | AWB issued from booking |
| Awb | HouseAwb | 1:N | `HouseAwb.masterAwbId` | consolidation (FHL) |
| Awb | ShipmentEvent | 1:N | `ShipmentEvent.awbId` | FSU timeline |
| Awb | Discrepancy | 1:N | `Discrepancy.awbId` | exceptions |
| Awb | DeliveryOrder | 1:N | `DeliveryOrder.awbId` | partial delivery supported |
| Awb | Claim | 1:N | `Claim.awbId` | loss/damage claims |
| AwbStock | Awb | 1:N | `Awb.stockId` | serial draw-down |
| ShipmentEvent | MessageLog | 0..1:1 | `ShipmentEvent.fsuMessageId` | FSU traceability |

## Key field notes

- **Awb**: `number` = `airlinePrefix(3)-serial(7)checkDigit(1)`; check digit = serial mod 7. `chargeableWeightKg` = max(gross, volumetric). `ratingDetails` JSON stores the full rating audit (applied rate type, weight break, rating-up flag, trace lines).
- **ShipmentEvent.status** ∈ {BKD, FOH, RCS, MAN, DEP, ARR, RCF, NFD, DLV, OFLD, CCA, CAN} — transitions validated by `src/lib/cargo/state-machine.ts`.
- **Rate**: `rateType` ∈ {M, N, Q}; `weightBreakKg` required for Q (45/100/250/500/1000). `origin/destination` accept `*` wildcards.
- **MessageLog**: direction IN/OUT, `standard` ∈ {CIMP, SSIM, CXML, ONERECORD}, `channel` ∈ {SITA, EMAIL, API, FILE}.
- **DgrDetails / dgrDetails JSON** (Booking & Awb): `{ unNumber, properShippingName, hazardClass, packingGroup, packingInstruction, quantityPerPieceKg, pieces, erGCode }`.
- **Uld.compatibleAircraft**: JSON array of aircraft type codes; `[]` = compatible with all.

## IATA Resolution 600a extension (Awb + child tables)

The `Awb` model carries the **full paper-AWB element set** (box numbers per Res 600a):

| Box | Awb field(s) |
|-----|--------------|
| 1A/1B | `airlinePrefix` + `serialNumber` + `checkDigit` |
| 1 / 1C | `origin`, `issuingCarrierName`, `issuingCarrierAddress` |
| 2/3 | `shipperName`, `shipperAddress`, `shipperAccountNumber`, `shipperTel` |
| 4/5 | `consigneeName`, `consigneeAddress`, `consigneeAccountNumber`, `consigneeTel` |
| 6/7/8 | `agentName`, `agentCity`, `agentIataCode`, `agentAccountNumber` |
| 9 / 10 | `requestedRouting`, `accountingInformation` |
| 11A–11F | `routingTo1`, `routingBy1`, `routingTo2`, `routingBy2`, `routingAirportOfDest` |
| 12 / 13 | `currency`, `chargesCode` |
| 14 / 15–18 | `weightCharge`, `valuationCharge`, `otherChargesDueAgent/Carrier` + `OtherCharge[]` |
| 20 / 21 | `declaredValueCarriage` (NVD), `declaredValueCustoms` (NVV) |
| 21A/21B | `awbFlightNo`, `awbFlightDate` |
| 22A–22L | **`AwbLine[]`** — `pieces`, `weightCode` (K/L), `grossWeightKg`, `rateClass` (M/N/Q/C/R/S/U/E/X), `commodityItemNo`, `chargeableWeightKg`, `ratePerKg`, `total`, `natureOfGoods`, `hsCode`, `dimensions`, `uldRef` |
| 23 | `handlingInfo`, `ociData` (JSON OCI lines) |
| 24/25 | `insuranceValue` (NIL when 0) |
| 26/27/30 | `executionDate`, `executionPlace`, `shipperSignature`, `carrierSignature` |

### New support tables

| Table | Purpose |
|-------|---------|
| `AwbLine` | Box 22 rating lines (one per consignment section) |
| `OtherCharge` | Boxes 15–18: `code` (XT/XF/IN/LA/SC...), `dueTo` (A/C), `paymentTerms` |
| `Cca` | Full CCA record: `ccaNumber`, `reasonCode`, original/revised snapshots, `diffAmount`, status |
| `PrintLog` | Print audit: `docType`, `refId`, `printedBy`, `station`, `copies` |

Validation lives in `src/lib/cargo/awb-600a.ts` (`validate600a()` returns per-box issues) and `GET /api/awb/{number}` returns `elements600a` + a regenerated `fwb600a` Cargo-IMP message.
