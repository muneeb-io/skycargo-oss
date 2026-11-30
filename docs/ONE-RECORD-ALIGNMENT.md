# ONE Record — Official Standard Alignment

**Reference basis:** the official IATA repository `IATA-Cargo/ONE-Record`
(cloned locally to `one-record-reference/ONE-Record-master/`, also uploaded as
`upload/ONE-Record-master.zip`). The implementation targets the **2025-07
standard, cargo ontology v3.2** (`working_draft/ontology/IATA-1R-DM-Ontology.ttl`,
11,261 lines, 173 `owl:Class` definitions) and the code-list ontology
(`IATA-1R-CL-Ontology.ttl`).

Implementation module: `src/lib/cargo/onerecord.ts`
API: `src/app/api/onerecord/route.ts`, `src/app/api/onerecord/events/route.ts`
UI: `src/components/cargo/OneRecord.tsx` (live JSON-LD explorer)

## 1. Namespace

| Item | Value (official) |
| --- | --- |
| `@context` | `https://onerecord.iata.org/ns/cargo#` |
| Object URI | `<server>/lr/<kebab-type>/<id>` (e.g. `/lr/waybill/55545600122`) |
| Version | `3.2 (2025-07 standard)` |

## 2. Class names — verified 1:1 against the official TTL

Every name in `ONE_RECORD_TYPES` was checked against
`<class> rdf:type owl:Class` in `IATA-1R-DM-Ontology.ttl`:

Waybill, WaybillLineItem, Piece, PieceGroup, Item, Shipment, Booking,
BookingOption, BookingShipment, Party, Company, Person, LogisticsAgent,
Address, Location, CodeListElement, Carrier, LogisticsEvent,
TransportMovement, TransportLegs, TransportMeans, **ULD**, LoadingUnit,
LoosePiece, UnitComposition, DgDeclaration, DgProductRadioactive,
CustomsInformation, SecurityDeclaration, BillingDetails, AccountingNote,
AccountNumber, Insurance, **Ratings**, **OtherCharge**, Product, ProductDg,
Dimensions, Value, **CurrencyValue**, **VolumetricWeight**, ExternalReference,
RegulatedEntity, ContactDetail, CO2Emissions, LogisticsObject,
PhysicalLogisticsObject.

Corrections made after TTL verification (previous draft → official v3.2):

| Draft (wrong) | Official v3.2 (fixed) |
| --- | --- |
| `Uld` | `ULD` |
| `Rating` | `Ratings` |
| `Charge` | `OtherCharge` |
| `Weight` | `VolumetricWeight` / `Value` |
| `Airport`, `Station` (as classes) | `Location` + `CodeListElement` codes |
| `HandlingInformation` (as class) | `textualHandlingInstructions` property |

## 3. Property usage — verified against `rdfs:domain` / `rdfs:range`

### Waybill (Domain :Waybill set)
`waybillPrefix`, `waybillNumber`, `waybillType` (S master / H house),
`modularCheckNumber` (true — mod-7 check digit included per 600a box 1B),
`departureLocation` / `arrivalLocation` → `Location.locationCodes[]`
(`CodeListElement` with the IATA 3-letter code) + `locationType`,
`shippingInfo` (**xsd:string** — 600a box 11 routing text
`TO1/… BY1/… TO2/… BY2/…`), `shipment` (embedded Shipment),
`waybillLineItems[]`, `weightValuationIndicator` / `otherChargesIndicator`
(`codes:PrepaidCollectIndicator` P/C), `otherCharges[]` (`OtherCharge`),
`carrierChargeCode` (600a box 13), `declaredValueForCarriage` /
`declaredValueForCustoms` (`CurrencyValue`, **0 = NVD/NVV**),
`accountingInformation` (box 10), `billingDetails` (`awbExecutionDate`,
`awbUseIndicator` R), `houseWaybills[]`.

### WaybillLineItem
`lineItemNumber`, `rcp` (pieces), `rateClassCode` (`codes:RateClassCode`),
`grossWeightForRate`, `chargeableWeightForRate` (`Value`, unit KGM),
`rateCharge` (`CurrencyValue.currencyUnit` + `numericalValue`).

### Shipment
`totalGrossWeight`, `totalVolume` (Value), `goodsDescription`,
`specialHandlingCodes[]` (`codes:SpecialHandlingCode`),
`involvedParties[]` (`Party`), `waybill` (back-reference `@id`).

### Piece
`upid`, `goodsDescription`, `slac`, `specialHandlingCodes[]`, `grossWeight`
(Value KGM), `coload`, `contentProducts[]` (`Product.hsCode` /
`ProductDg.unNumber`), `securityDeclarations[]` (`SecurityDeclaration.securityStatus`
→ `codes:SecurityStatus`), `ofShipment` (→ Shipment `@id`), `loadingUnit`
(`ULD.uldSerialNumber`).

### Party
`partyRole` + `partyDetails` (`Company.name`, agent:
`iataCargoAgentCode`). Account numbers remain 600a boxes 3/5/8 system-of-record
data (the ontology carries them on `AccountNumber` objects linked by the
carrier's own profile, not embedded here).

### LogisticsEvent
`eventCode` (FSU code BKD/RCS/DEP/…), `eventName` (mapped business name),
`eventDate` (ISO 8601), `eventLocation` (`Location` + `CodeListElement`),
`eventFor` (`@id`+`@type`), `recordingOrganization` (`Company`) when an actor
is present. Free-text remarks stay in the system `MessageLog` — the official
ontology defines no remarks property on LogisticsEvent.

### OtherCharge (600a boxes 15–18)
`otherChargeCode` (`codes:OtherChargeCode` XT/XF/SC/…),
`otherChargeAmount` (`CurrencyValue`), `entitlement`
(`codes:EntitlementCode` A = due agent, C = due carrier), `chargePaymentType`
(P/C).

## 4. Corrections in consumers

- `POST /api/onerecord` event URIs now key off the official `eventDate`
  property (previously read a non-existent `eventDateTime` → `NaN` timestamps
  in URIs).

## 5. Verification

- `tests/unit/awb-600a.test.ts` — “ONE Record v3.2 official alignment”
  suite asserts the official class list, URI pattern, `modularCheckNumber`,
  `locationCodes`/`CodeListElement`, `currencyUnit`, `grossWeightForRate` /
  `chargeableWeightForRate`, NVD-by-zero declared values, `Party{partyRole,
  partyDetails: Company}`, `Piece.ofShipment` + `securityDeclarations`,
  `eventDate`.
- Full suite: **236 tests passing** (143 unit + 93 integration/security).
- Live check: `POST /api/onerecord {"awbNumber":"555-45600122"}` produced
  versioned Waybill + Piece + 8 LogisticsEvent objects in the official shape
  (visible in the ONE Record screen JSON-LD explorer).
