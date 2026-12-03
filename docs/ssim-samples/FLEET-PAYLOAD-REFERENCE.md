# Fleet Payload Reference · A319 → A380 / 737 → 747-8

Route-planning payload plate for the aircraft types that operate the demo
network. Values are the **approximate planning figures** used by Aircraft
Profiling (`src/lib/cargo/constants.ts` → seeded types) — belly cargo
capacity is always route/season dependent (passenger load, bags, range), so
treat every number as a demo figure, not an official weight & balance value.

> Sources of truth in production: the manufacturer ACAP documents, the
> airline's Weight & Balance manual and AHM 760. None of those are reproduced
> here — this plate only mirrors the seed dataset.

## Wide-body passenger (belly cargo)

| Type | IATA code | Category | Max structural payload (kg) | Belly volume (m³) | ULD positions | Typical ULDs |
| --- | --- | --- | --- | --- | --- | --- |
| Boeing 777-300ER | 77W | PASSENGER | 50,000 | 380 | 28 | AKE, PMC, PAG |
| Airbus A330-200 | A332 | PASSENGER | 42,000 | 300 | 18 | AKE, PMC, PAG |
| Airbus A330-300 | A333 | PASSENGER | 45,000 | 350 | 22 | AKE, PMC, PAG |
| Airbus A350-900 | A359 | PASSENGER | 45,000 | 360 | 22 | AKE, PMC, PAG |
| Airbus A380-800 | A388 | PASSENGER | 84,000 | 590 | 32 | AKE, PMC, PAG |
| Boeing 747-400 | 744 | PASSENGER | 26,000 | 220 | 30 | AKE, PMC, PAG |
| Boeing 787-9 | 789 | PASSENGER | 24,000 | 160 | 18 | AKE, PMC |
| Boeing 747-400M Combi | 74M | COMBI | 58,000 | 380 | 30 | AKE, PMC, PAG, AMA |

## Narrow-body passenger (belly cargo)

| Type | IATA code | Category | Max payload (kg) | Belly volume (m³) | ULD positions | Typical ULDs |
| --- | --- | --- | --- | --- | --- | --- |
| Airbus A319 | A319 | PASSENGER | 4,800 | 22 | 2 | AKE, AKH |
| Airbus A320 | A320 | PASSENGER | 4,500 | 30 | 4 | AKE, AKH |
| Airbus A321 | A321 | PASSENGER | 5,500 | 36 | 5 | AKE, AKH |
| Boeing 737-900 | B739 | PASSENGER | 5,500 | 34 | 5 | AKE, AKH |
| Embraer E190 | E190 | PASSENGER | 2,800 | 15 | 2 | AKE, AKH |
| ATR 72-500 | AT7 | PASSENGER | 1,500 | 10 | bulk | loose load |

## Freighters & combis

| Type | IATA code | Category | Max payload (kg) | Volume (m³) | ULD positions | Typical ULDs |
| --- | --- | --- | --- | --- | --- | --- |
| Airbus A321F | A21F | CARGO | 27,000 | 160 | 14 | AKE, PMC, PAG |
| Airbus A330-200F | A33F | CARGO | 61,000 | 440 | 30 | AKE, PMC, PAG, AMA |
| Boeing 737-300F | B37F | CARGO | 16,000 | 90 | 11 | AKE, PMC, PAG |
| Boeing 737-800BCF | B738 | CARGO | 23,000 | 130 | 14 | AKE, PMC, PAG |
| Boeing 767-300F | B763 | CARGO | 52,000 | 350 | 26 | AKE, PMC, PAG, AMA |
| Boeing 777F | B77F | CARGO | 102,000 | 650 | 43 | AKE, PMC, PAG, AMA |
| Boeing 747-8F | B748 | CARGO | 134,000 | 890 | 44 | AKE, PMC, PAG, AMA, PLA |

## How the network uses this plate (route-wise space planning)

1. **Aircraft Profiling** stores per-type + per-lane capacity plans
   (`default / freeSale / ffr / max` payload & volume + deck positions).
2. The **SSIM expander** materialises each schedule leg with the operating
   type's `maxPayloadKg / maxVolumeM3 / uldPositions` on the Flight row.
3. **Bookings & rating** size consignments against the remaining payload of
   the selected flight — the demo seed books AWBs onto flights while
   `booked kg < 82 %` of max payload, leaving the "space available" the user
   asked for visible on the movement board (load-factor bar per leg).
4. **Flight Movement** groups legs per tail (`AircraftProfile.registration`)
   and shows booked kg / pieces / ULDs / load % per leg, plus the transit
   connections onto the next flight out of the landing station.

Registrations in the demo fleet follow the `XX-C**` plate (500 tails,
`AircraftProfile` rows) — fictional, SSIM-style formatting.
