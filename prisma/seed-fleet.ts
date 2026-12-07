/**
 * FLEET / SCHEDULE / AWB DEMO DATASET · the "500 aircraft + full network"
 * expansion seed (user spec: December 2026 batch).
 *
 *   bun prisma/seed-fleet.ts
 *
 * What it builds (all deterministic — same output every run):
 *   · 32 airports (PK domestic + GCC + Asia + Europe + Africa) with IANA
 *     timezones — the base for the 3-mode time display
 *   · 21 aircraft types A319 → A380, B737 → B747-8 (belly, freighter,
 *     combi) with route-usable payload/volume/ULD-position data
 *   · 500 aircraft (AircraftProfile rows, XX-Cxx registrations)
 *   · 84+ schedule directions → 76k+ materialised flights covering
 *     01-Jan-2026 → 31-Dec-2027 (user spec: "31 dec 2027 taq schedule")
 *   · 650 AWBs — exactly 50 per month × 13 months (Jan-2026 → Jan-2027),
 *     covering EVERY state the user asked for:
 *       booked (BKD) · full AWB flow · house AWBs · FOH · pre-manifest
 *       (RCS) · manifest (MAN) · departed (DEP) · arrived (ARR/RCF/NFD)
 *       · delivered + warehouse charges · offloaded (full) · offloaded
 *       (partial, remainder re-flown) · discrepancy cases · transit /
 *       connecting cargo (2-leg routings surfaced on the movement board)
 *   · ULD fleet + build-ups, FSU/FWB/FHL message logs, discrepancies,
 *     delivery orders + POD, warehouse-charge general invoices, claims,
 *     manifests + NOTOCs, arrival emails
 *
 * Master data the main seed owns (users, participants beyond the two new
 * agents, EDI addresses, notification templates) is preserved; everything
 * flight/AWB-related is wiped and regenerated. Re-running is safe.
 */
import { PrismaClient } from '@prisma/client'
import { buildAwbNumber } from '../src/lib/cargo/awb'
import { calculateChargeableWeight, rateShipment, type RateEntry } from '../src/lib/cargo/rating-engine'
import { buildFsuMessage, buildFwbMessage, buildFhlMessage } from '../src/lib/cargo/cimp'
import { bookingRef, discrepancyRef, deliveryRef, claimRef, CARRIER } from '../src/lib/cargo/constants'
import { localToUtc, tzOffsetMinutes, STATION_TZ } from '../src/lib/cargo/tz'

const db = new PrismaClient()

// ---------- deterministic RNG (mulberry32) — same dataset every run ----
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rng = mulberry32(20261201)
const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length)]
const rand = (min: number, max: number) => min + rng() * (max - min)
const randInt = (min: number, max: number) => Math.floor(rand(min, max + 1))

let idSeq = 0
const nid = (p: string) => `${p}_sf_${String(++idSeq).padStart(7, '0')}`

const NOW = new Date()
const HISTORY_FROM = new Date('2026-01-01T00:00:00Z')
const SCHEDULE_TO = new Date('2027-12-31T23:59:00Z')

// =====================================================================
// 1 · AIRPORTS — 32 stations, PK domestic + GCC + Asia + Europe + Africa
// =====================================================================
const ZONES = [
  { code: 'PK-NORTH', name: 'Pakistan North', notes: 'Islamabad + Lahore corridor' },
  { code: 'PK-SOUTH', name: 'Pakistan South', notes: 'Karachi gateway (sea/air hub)' },
  { code: 'GCC', name: 'Gulf Cooperation Council', notes: 'Gulf stations handled via DXB regional office' },
  { code: 'APAC', name: 'Asia Pacific', notes: 'Far East online stations' },
  { code: 'EUROPE', name: 'Europe', notes: 'EU gateway; ICS2 pre-lodgement applies' },
  { code: 'AFRICA', name: 'Africa', notes: 'Nairobi cargo hub, flower/perishable interline' },
]

const AIRPORTS: Array<{ iata: string; name: string; city: string; country: string; tz: string; zone: string; ec: boolean }> = [
  { iata: 'LHE', name: 'Allama Iqbal International', city: 'Lahore', country: 'Pakistan', tz: 'Asia/Karachi', zone: 'PK-NORTH', ec: true },
  { iata: 'KHI', name: 'Jinnah International', city: 'Karachi', country: 'Pakistan', tz: 'Asia/Karachi', zone: 'PK-SOUTH', ec: true },
  { iata: 'ISB', name: 'Islamabad International', city: 'Islamabad', country: 'Pakistan', tz: 'Asia/Karachi', zone: 'PK-NORTH', ec: true },
  { iata: 'PEW', name: 'Bacha Khan International', city: 'Peshawar', country: 'Pakistan', tz: 'Asia/Karachi', zone: 'PK-NORTH', ec: false },
  { iata: 'SKT', name: 'Sialkot International', city: 'Sialkot', country: 'Pakistan', tz: 'Asia/Karachi', zone: 'PK-NORTH', ec: false },
  { iata: 'OPL', name: 'Multan International', city: 'Multan', country: 'Pakistan', tz: 'Asia/Karachi', zone: 'PK-SOUTH', ec: false },
  { iata: 'GIL', name: 'Gilgit Airport', city: 'Gilgit', country: 'Pakistan', tz: 'Asia/Karachi', zone: 'PK-NORTH', ec: false },
  { iata: 'DXB', name: 'Dubai International', city: 'Dubai', country: 'UAE', tz: 'Asia/Dubai', zone: 'GCC', ec: true },
  { iata: 'AUH', name: 'Zayed International', city: 'Abu Dhabi', country: 'UAE', tz: 'Asia/Dubai', zone: 'GCC', ec: true },
  { iata: 'RUH', name: 'King Khalid International', city: 'Riyadh', country: 'Saudi Arabia', tz: 'Asia/Riyadh', zone: 'GCC', ec: true },
  { iata: 'JED', name: 'King Abdulaziz International', city: 'Jeddah', country: 'Saudi Arabia', tz: 'Asia/Riyadh', zone: 'GCC', ec: true },
  { iata: 'DMM', name: 'King Fahd International', city: 'Dammam', country: 'Saudi Arabia', tz: 'Asia/Riyadh', zone: 'GCC', ec: false },
  { iata: 'MCT', name: 'Muscat International', city: 'Muscat', country: 'Oman', tz: 'Asia/Muscat', zone: 'GCC', ec: true },
  { iata: 'KWI', name: 'Kuwait International', city: 'Kuwait City', country: 'Kuwait', tz: 'Asia/Kuwait', zone: 'GCC', ec: true },
  { iata: 'BAH', name: 'Bahrain International', city: 'Manama', country: 'Bahrain', tz: 'Asia/Bahrain', zone: 'GCC', ec: false },
  { iata: 'DOH', name: 'Hamad International', city: 'Doha', country: 'Qatar', tz: 'Asia/Qatar', zone: 'GCC', ec: true },
  { iata: 'BKK', name: 'Suvarnabhumi Airport', city: 'Bangkok', country: 'Thailand', tz: 'Asia/Bangkok', zone: 'APAC', ec: true },
  { iata: 'KUL', name: 'Kuala Lumpur International', city: 'Kuala Lumpur', country: 'Malaysia', tz: 'Asia/Kuala_Lumpur', zone: 'APAC', ec: true },
  { iata: 'SIN', name: 'Changi Airport', city: 'Singapore', country: 'Singapore', tz: 'Asia/Singapore', zone: 'APAC', ec: true },
  { iata: 'PVG', name: 'Shanghai Pudong International', city: 'Shanghai', country: 'China', tz: 'Asia/Shanghai', zone: 'APAC', ec: true },
  { iata: 'DEL', name: 'Indira Gandhi International', city: 'Delhi', country: 'India', tz: 'Asia/Kolkata', zone: 'APAC', ec: false },
  { iata: 'BOM', name: 'Chhatrapati Shivaji Maharaj International', city: 'Mumbai', country: 'India', tz: 'Asia/Kolkata', zone: 'APAC', ec: false },
  { iata: 'CMB', name: 'Bandaranaike International', city: 'Colombo', country: 'Sri Lanka', tz: 'Asia/Colombo', zone: 'APAC', ec: false },
  { iata: 'DAC', name: 'Hazrat Shahjalal International', city: 'Dhaka', country: 'Bangladesh', tz: 'Asia/Dhaka', zone: 'APAC', ec: false },
  { iata: 'KTM', name: 'Tribhuvan International', city: 'Kathmandu', country: 'Nepal', tz: 'Asia/Kathmandu', zone: 'APAC', ec: false },
  { iata: 'LHR', name: 'Heathrow Airport', city: 'London', country: 'United Kingdom', tz: 'Europe/London', zone: 'EUROPE', ec: true },
  { iata: 'FRA', name: 'Frankfurt Airport', city: 'Frankfurt', country: 'Germany', tz: 'Europe/Berlin', zone: 'EUROPE', ec: true },
  { iata: 'CDG', name: 'Paris Charles de Gaulle', city: 'Paris', country: 'France', tz: 'Europe/Paris', zone: 'EUROPE', ec: true },
  { iata: 'AMS', name: 'Amsterdam Airport Schiphol', city: 'Amsterdam', country: 'Netherlands', tz: 'Europe/Amsterdam', zone: 'EUROPE', ec: true },
  { iata: 'MXP', name: 'Milan Malpensa Airport', city: 'Milan', country: 'Italy', tz: 'Europe/Rome', zone: 'EUROPE', ec: true },
  { iata: 'IST', name: 'Istanbul Airport', city: 'Istanbul', country: 'Türkiye', tz: 'Europe/Istanbul', zone: 'EUROPE', ec: true },
  { iata: 'NBO', name: 'Jomo Kenyatta International', city: 'Nairobi', country: 'Kenya', tz: 'Africa/Nairobi', zone: 'AFRICA', ec: false },
]

// =====================================================================
// 2 · AIRCRAFT TYPES — belly + freighter + combi, A319 → A380 / 737 → 747
// =====================================================================
interface TypeSpec {
  code: string; name: string; cat: 'PASSENGER' | 'CARGO' | 'COMBI'
  payload: number; volume: number; positions: number; ulds: string[]
}
const TYPES: TypeSpec[] = [
  { code: 'A319', name: 'Airbus A319 (belly)', cat: 'PASSENGER', payload: 4800, volume: 22, positions: 2, ulds: ['AKE', 'AKH'] },
  { code: 'A320', name: 'Airbus A320 (belly)', cat: 'PASSENGER', payload: 4500, volume: 30, positions: 4, ulds: ['AKE', 'AKH'] },
  { code: 'A321', name: 'Airbus A321 (belly)', cat: 'PASSENGER', payload: 5500, volume: 36, positions: 5, ulds: ['AKE', 'AKH'] },
  { code: 'A21F', name: 'Airbus A321F Freighter', cat: 'CARGO', payload: 27000, volume: 160, positions: 14, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'A332', name: 'Airbus A330-200 (belly)', cat: 'PASSENGER', payload: 42000, volume: 300, positions: 18, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'A333', name: 'Airbus A330-300 (belly)', cat: 'PASSENGER', payload: 45000, volume: 350, positions: 22, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'A359', name: 'Airbus A350-900 (belly)', cat: 'PASSENGER', payload: 45000, volume: 360, positions: 22, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'A388', name: 'Airbus A380-800 (belly)', cat: 'PASSENGER', payload: 84000, volume: 590, positions: 32, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'A33F', name: 'Airbus A330-200F Freighter', cat: 'CARGO', payload: 61000, volume: 440, positions: 30, ulds: ['AKE', 'PMC', 'PAG', 'AMA'] },
  { code: 'B739', name: 'Boeing 737-900 (belly)', cat: 'PASSENGER', payload: 5500, volume: 34, positions: 5, ulds: ['AKE', 'AKH'] },
  { code: 'B37F', name: 'Boeing 737-300F Freighter', cat: 'CARGO', payload: 16000, volume: 90, positions: 11, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'B738', name: 'Boeing 737-800BCF Freighter', cat: 'CARGO', payload: 23000, volume: 130, positions: 14, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'B744', name: 'Boeing 747-400 (belly)', cat: 'PASSENGER', payload: 26000, volume: 220, positions: 30, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'B74M', name: 'Boeing 747-400M Combi', cat: 'COMBI', payload: 58000, volume: 380, positions: 30, ulds: ['AKE', 'PMC', 'PAG', 'AMA'] },
  { code: 'B748', name: 'Boeing 747-8F Freighter', cat: 'CARGO', payload: 134000, volume: 890, positions: 44, ulds: ['AKE', 'PMC', 'PAG', 'AMA', 'PLA'] },
  { code: 'B763', name: 'Boeing 767-300F Freighter', cat: 'CARGO', payload: 52000, volume: 350, positions: 26, ulds: ['AKE', 'PMC', 'PAG', 'AMA'] },
  { code: 'B77F', name: 'Boeing 777F Freighter', cat: 'CARGO', payload: 102000, volume: 650, positions: 43, ulds: ['AKE', 'PMC', 'PAG', 'AMA'] },
  { code: 'B77W', name: 'Boeing 777-300ER (belly)', cat: 'PASSENGER', payload: 50000, volume: 380, positions: 28, ulds: ['AKE', 'PMC', 'PAG'] },
  { code: 'B789', name: 'Boeing 787-9 (belly)', cat: 'PASSENGER', payload: 24000, volume: 160, positions: 18, ulds: ['AKE', 'PMC'] },
  { code: 'AT7', name: 'ATR 72-500 (bulk load)', cat: 'PASSENGER', payload: 1500, volume: 10, positions: 0, ulds: [] },
  { code: 'E190', name: 'Embraer E190 (belly)', cat: 'PASSENGER', payload: 2800, volume: 15, positions: 2, ulds: ['AKE', 'AKH'] },
]
const typeByCode = new Map(TYPES.map((t) => [t.code, t]))

// =====================================================================
// 3 · LANES — both directions, route-wise block time, weekly frequency
// =====================================================================
interface LaneSpec {
  a: string; b: string; blockMin: number
  days: string
  std: string
  pool: string[]
}
const FREIGHTER_POOL = ['A21F', 'A33F', 'B37F', 'B738', 'B763', 'B77F', 'B748']
const PAX_NARROW = ['A319', 'A320', 'A321', 'B739', 'E190']
const PAX_LONG = ['A332', 'A333', 'A359', 'B77W', 'A388', 'B744', 'B789']

const LANES: LaneSpec[] = [
  // Pakistan domestic — narrow bodies + ATR, high frequency
  { a: 'LHE', b: 'KHI', blockMin: 70, days: '1234567', std: '0645', pool: PAX_NARROW },
  { a: 'KHI', b: 'LHE', blockMin: 70, days: '1234567', std: '0845', pool: PAX_NARROW },
  { a: 'LHE', b: 'ISB', blockMin: 40, days: '1234567', std: '0700', pool: ['AT7', 'A320', 'E190'] },
  { a: 'ISB', b: 'LHE', blockMin: 40, days: '1234567', std: '0830', pool: ['AT7', 'A320', 'E190'] },
  { a: 'ISB', b: 'KHI', blockMin: 90, days: '1234567', std: '1030', pool: PAX_NARROW },
  { a: 'KHI', b: 'ISB', blockMin: 90, days: '1234567', std: '1300', pool: PAX_NARROW },
  { a: 'KHI', b: 'PEW', blockMin: 80, days: '135', std: '1530', pool: ['AT7', 'A320'] },
  { a: 'PEW', b: 'KHI', blockMin: 80, days: '135', std: '1730', pool: ['AT7', 'A320'] },
  { a: 'LHE', b: 'OPL', blockMin: 55, days: '246', std: '0930', pool: ['AT7', 'A320'] },
  { a: 'OPL', b: 'LHE', blockMin: 55, days: '246', std: '1130', pool: ['AT7', 'A320'] },
  { a: 'LHE', b: 'SKT', blockMin: 35, days: '36', std: '1015', pool: ['AT7', 'E190'] },
  { a: 'SKT', b: 'LHE', blockMin: 35, days: '36', std: '1200', pool: ['AT7', 'E190'] },
  { a: 'ISB', b: 'GIL', blockMin: 60, days: '25', std: '0900', pool: ['AT7'] },
  { a: 'GIL', b: 'ISB', blockMin: 60, days: '25', std: '1100', pool: ['AT7'] },
  // Gulf — the workhorse network (pax belly + freighter lift)
  { a: 'LHE', b: 'DXB', blockMin: 200, days: '1234567', std: '0230', pool: [...PAX_NARROW, 'A332', 'A333', 'B77W', 'A21F', 'B738', 'B763'] },
  { a: 'DXB', b: 'LHE', blockMin: 200, days: '1234567', std: '0700', pool: [...PAX_NARROW, 'A332', 'A333', 'B77W', 'A21F', 'B738', 'B763'] },
  { a: 'KHI', b: 'DXB', blockMin: 135, days: '1234567', std: '0315', pool: [...PAX_NARROW, 'A332', 'A333', 'A21F', 'B738', 'B763'] },
  { a: 'DXB', b: 'KHI', blockMin: 135, days: '1234567', std: '0645', pool: [...PAX_NARROW, 'A332', 'A333', 'A21F', 'B738', 'B763'] },
  { a: 'ISB', b: 'DXB', blockMin: 190, days: '1234567', std: '0400', pool: ['A320', 'A321', 'A332', 'B77W', 'B738'] },
  { a: 'DXB', b: 'ISB', blockMin: 190, days: '1234567', std: '0800', pool: ['A320', 'A321', 'A332', 'B77W', 'B738'] },
  { a: 'LHE', b: 'AUH', blockMin: 205, days: '1357', std: '0500', pool: ['A320', 'A321', 'A332'] },
  { a: 'AUH', b: 'LHE', blockMin: 205, days: '1357', std: '0915', pool: ['A320', 'A321', 'A332'] },
  { a: 'KHI', b: 'AUH', blockMin: 140, days: '2467', std: '0600', pool: ['A320', 'A321', 'A332', 'A21F'] },
  { a: 'AUH', b: 'KHI', blockMin: 140, days: '2467', std: '0930', pool: ['A320', 'A321', 'A332', 'A21F'] },
  { a: 'LHE', b: 'JED', blockMin: 330, days: '1234567', std: '0900', pool: PAX_LONG },
  { a: 'JED', b: 'LHE', blockMin: 330, days: '1234567', std: '0130', pool: PAX_LONG },
  { a: 'KHI', b: 'JED', blockMin: 310, days: '1234567', std: '1030', pool: PAX_LONG },
  { a: 'JED', b: 'KHI', blockMin: 310, days: '1234567', std: '0230', pool: PAX_LONG },
  { a: 'ISB', b: 'RUH', blockMin: 310, days: '12345', std: '1100', pool: ['A332', 'A333', 'B77W'] },
  { a: 'RUH', b: 'ISB', blockMin: 310, days: '12345', std: '0400', pool: ['A332', 'A333', 'B77W'] },
  { a: 'LHE', b: 'RUH', blockMin: 320, days: '2467', std: '1200', pool: ['A332', 'A333', 'B77W', 'A388'] },
  { a: 'RUH', b: 'LHE', blockMin: 320, days: '2467', std: '0500', pool: ['A332', 'A333', 'B77W', 'A388'] },
  { a: 'LHE', b: 'DMM', blockMin: 200, days: '246', std: '1445', pool: ['A320', 'A321', 'A332'] },
  { a: 'DMM', b: 'LHE', blockMin: 200, days: '246', std: '1800', pool: ['A320', 'A321', 'A332'] },
  { a: 'LHE', b: 'MCT', blockMin: 195, days: '2357', std: '2000', pool: ['A320', 'A321', 'A332'] },
  { a: 'MCT', b: 'LHE', blockMin: 195, days: '2357', std: '0030', pool: ['A320', 'A321', 'A332'] },
  { a: 'KHI', b: 'MCT', blockMin: 120, days: '1234', std: '1600', pool: ['A320', 'A321', 'A33F'] },
  { a: 'MCT', b: 'KHI', blockMin: 120, days: '1234', std: '1930', pool: ['A320', 'A321', 'A33F'] },
  { a: 'LHE', b: 'KWI', blockMin: 240, days: '146', std: '0700', pool: ['A320', 'A321', 'A332'] },
  { a: 'KWI', b: 'LHE', blockMin: 240, days: '146', std: '1130', pool: ['A320', 'A321', 'A332'] },
  { a: 'LHE', b: 'DOH', blockMin: 235, days: '257', std: '0830', pool: ['A320', 'A321', 'A332'] },
  { a: 'DOH', b: 'LHE', blockMin: 235, days: '257', std: '1230', pool: ['A320', 'A321', 'A332'] },
  // Asia — long-haul pax + the transit backbone (DXB/BKK hubs)
  { a: 'LHE', b: 'BKK', blockMin: 305, days: '1234567', std: '2200', pool: ['A332', 'A333', 'B77W', 'B789', 'A21F', 'B738'] },
  { a: 'BKK', b: 'LHE', blockMin: 305, days: '1234567', std: '0230', pool: ['A332', 'A333', 'B77W', 'B789', 'A21F', 'B738'] },
  { a: 'KHI', b: 'BKK', blockMin: 290, days: '12345', std: '2300', pool: ['A332', 'A333', 'B77W', 'A21F'] },
  { a: 'BKK', b: 'KHI', blockMin: 290, days: '12345', std: '0300', pool: ['A332', 'A333', 'B77W', 'A21F'] },
  { a: 'LHE', b: 'KUL', blockMin: 360, days: '257', std: '1130', pool: ['A333', 'B77W', 'B789'] },
  { a: 'KUL', b: 'LHE', blockMin: 360, days: '257', std: '1500', pool: ['A333', 'B77W', 'B789'] },
  { a: 'KHI', b: 'SIN', blockMin: 345, days: '1357', std: '0800', pool: ['A333', 'B77W', 'B789'] },
  { a: 'SIN', b: 'KHI', blockMin: 345, days: '1357', std: '1130', pool: ['A333', 'B77W', 'B789'] },
  { a: 'LHE', b: 'DEL', blockMin: 60, days: '2467', std: '1000', pool: ['A320', 'A321'] },
  { a: 'DEL', b: 'LHE', blockMin: 60, days: '2467', std: '1200', pool: ['A320', 'A321'] },
  { a: 'KHI', b: 'BOM', blockMin: 110, days: '136', std: '1100', pool: ['A320', 'A321'] },
  { a: 'BOM', b: 'KHI', blockMin: 110, days: '136', std: '1330', pool: ['A320', 'A321'] },
  { a: 'LHE', b: 'DAC', blockMin: 170, days: '245', std: '1400', pool: ['A320', 'A321', 'A332'] },
  { a: 'DAC', b: 'LHE', blockMin: 170, days: '245', std: '1645', pool: ['A320', 'A321', 'A332'] },
  { a: 'KHI', b: 'CMB', blockMin: 255, days: '1367', std: '0900', pool: ['A320', 'A321', 'A332'] },
  { a: 'CMB', b: 'KHI', blockMin: 255, days: '1367', std: '1230', pool: ['A320', 'A321', 'A332'] },
  { a: 'KHI', b: 'KTM', blockMin: 160, days: '36', std: '0930', pool: ['A320', 'A321'] },
  { a: 'KTM', b: 'KHI', blockMin: 160, days: '36', std: '1145', pool: ['A320', 'A321'] },
  // transit backbone legs (feeds the connecting-cargo demos)
  { a: 'DXB', b: 'BKK', blockMin: 330, days: '12345', std: '0230', pool: ['A332', 'A333', 'B77W', 'A33F'] },
  { a: 'BKK', b: 'DXB', blockMin: 330, days: '12345', std: '0900', pool: ['A332', 'A333', 'B77W', 'A33F'] },
  { a: 'BKK', b: 'PVG', blockMin: 290, days: '12345', std: '0830', pool: ['A333', 'B77W', 'B789'] },
  { a: 'PVG', b: 'BKK', blockMin: 290, days: '12345', std: '1200', pool: ['A333', 'B77W', 'B789'] },
  { a: 'BKK', b: 'SIN', blockMin: 165, days: '123456', std: '1030', pool: ['A320', 'A321', 'A332'] },
  { a: 'SIN', b: 'BKK', blockMin: 165, days: '123456', std: '1330', pool: ['A320', 'A321', 'A332'] },
  // Europe — long-haul pax + dedicated freighter lift
  { a: 'LHE', b: 'LHR', blockMin: 475, days: '12345', std: '0930', pool: ['A333', 'B77W', 'A359'] },
  { a: 'LHR', b: 'LHE', blockMin: 475, days: '12345', std: '1445', pool: ['A333', 'B77W', 'A359'] },
  { a: 'LHE', b: 'IST', blockMin: 295, days: '246', std: '0630', pool: ['A321', 'A332', 'B77W'] },
  { a: 'IST', b: 'LHE', blockMin: 295, days: '246', std: '1100', pool: ['A321', 'A332', 'B77W'] },
  { a: 'LHE', b: 'FRA', blockMin: 425, days: '1234', std: '0300', pool: FREIGHTER_POOL },
  { a: 'FRA', b: 'LHE', blockMin: 425, days: '1234', std: '1030', pool: FREIGHTER_POOL },
  { a: 'KHI', b: 'CDG', blockMin: 455, days: '156', std: '0330', pool: FREIGHTER_POOL },
  { a: 'CDG', b: 'KHI', blockMin: 455, days: '156', std: '1100', pool: FREIGHTER_POOL },
  { a: 'LHE', b: 'AMS', blockMin: 440, days: '2356', std: '0400', pool: FREIGHTER_POOL },
  { a: 'AMS', b: 'LHE', blockMin: 440, days: '2356', std: '1130', pool: FREIGHTER_POOL },
  { a: 'KHI', b: 'MXP', blockMin: 390, days: '47', std: '0400', pool: ['A33F', 'B763', 'B77F'] },
  { a: 'MXP', b: 'KHI', blockMin: 390, days: '47', std: '1130', pool: ['A33F', 'B763', 'B77F'] },
  { a: 'DXB', b: 'FRA', blockMin: 385, days: '12345', std: '0330', pool: ['A33F', 'B77F', 'B763'] },
  { a: 'FRA', b: 'DXB', blockMin: 385, days: '12345', std: '1130', pool: ['A33F', 'B77F', 'B763'] },
  { a: 'DXB', b: 'LHR', blockMin: 425, days: '12345', std: '0230', pool: ['A332', 'A333', 'B77W', 'B748'] },
  { a: 'LHR', b: 'DXB', blockMin: 425, days: '12345', std: '0930', pool: ['A332', 'A333', 'B77W', 'B748'] },
  // Africa
  { a: 'KHI', b: 'NBO', blockMin: 300, days: '26', std: '0700', pool: ['A320', 'A332'] },
  { a: 'NBO', b: 'KHI', blockMin: 300, days: '26', std: '1200', pool: ['A320', 'A332'] },
]

// transit chains used for connecting cargo (A → HUB → final; the movement
// board "Connections" block maps these onto the next leg out of the hub)
const TRANSIT_CHAINS: Array<{ a: string; hub: string; c: string }> = [
  { a: 'LHE', hub: 'DXB', c: 'FRA' },
  { a: 'LHE', hub: 'DXB', c: 'LHR' },
  { a: 'KHI', hub: 'DXB', c: 'FRA' },
  { a: 'KHI', hub: 'DXB', c: 'LHR' },
  { a: 'ISB', hub: 'DXB', c: 'LHR' },
  { a: 'LHE', hub: 'BKK', c: 'PVG' },
  { a: 'KHI', hub: 'BKK', c: 'SIN' },
  { a: 'LHE', hub: 'BKK', c: 'SIN' },
  { a: 'KHI', hub: 'BKK', c: 'PVG' },
]

// =====================================================================
// 4 · COMMODITIES / PARTIES — realistic PK export/import mix
// =====================================================================
const COMMODITIES: Array<{ code: string; desc: string; hs: string; shc: string; perKg: [number, number]; dgr?: { un: string; name: string; cls: string; pg: string } }> = [
  { code: 'GEN', desc: 'Home textiles · bed linen', hs: '630260', shc: '', perKg: [180, 2600] },
  { code: 'GEN', desc: 'Leather garments & accessories', hs: '420321', shc: '', perKg: [120, 900] },
  { code: 'GEN', desc: 'Surgical instruments', hs: '901890', shc: '', perKg: [60, 800] },
  { code: 'GEN', desc: 'Sports goods · footballs', hs: '9506', shc: '', perKg: [90, 1500] },
  { code: 'GEN', desc: 'Auto parts · engine components', hs: '8708', shc: 'HEA', perKg: [250, 4200] },
  { code: 'GEN', desc: 'Electronics & accessories', hs: '847130', shc: '', perKg: [40, 1200] },
  { code: 'PER', desc: 'Fresh mangoes (Sindhri)', hs: '081090', shc: 'PER', perKg: [400, 4800] },
  { code: 'PER', desc: 'Fresh citrus (Kinnow)', hs: '080510', shc: 'PER', perKg: [500, 5200] },
  { code: 'PER', desc: 'Fresh vegetables mix', hs: '070999', shc: 'PER', perKg: [200, 1800] },
  { code: 'PHI', desc: 'Pharmaceuticals · cold chain 2-8C', hs: '300420', shc: 'ICE', perKg: [80, 700] },
  { code: 'VAL', desc: 'Jewellery & precious stones', hs: '711319', shc: 'VAL', perKg: [20, 150] },
  { code: 'DGR', desc: 'Lithium-ion batteries (UN 3480)', hs: '850760', shc: 'DGR', perKg: [50, 900], dgr: { un: 'UN 3480', name: 'Lithium ion batteries', cls: '9', pg: 'II' } },
  { code: 'DGR', desc: 'Paint & flammable liquids (UN 1263)', hs: '320910', shc: 'DGR', perKg: [150, 1800], dgr: { un: 'UN 1263', name: 'Paint', cls: '3', pg: 'III' } },
  { code: 'AVI', desc: 'Live tropical fish (shipments)', hs: '030119', shc: 'AVI', perKg: [60, 400] },
  { code: 'HEA', desc: 'Machinery parts · oversized', hs: '843290', shc: 'BIG', perKg: [800, 9000] },
]
const SHIPPERS = [
  'Sialkot Textile Mills', 'Karachi Leather Exports', 'Pak Surgical Corp', 'Lahore Sports Industries',
  'Indus Agro Exports', 'Ravi Pharma Distribution', 'Faisalabad Yarn Combine', 'Gujranwala Auto Parts',
  'Peshawar Handicrafts Co.', 'Multan Fresh Produce', 'Sindh Mango Growers Coop', 'Karachi Electronics Ltd',
]
const CONSIGNEES = [
  'Emirates General Trading LLC', 'Gulf Fresh Produce Co', 'EuroPharma Distribution GmbH',
  'UK Motors Ltd', 'Maple Fresh Imports Inc', 'Al Wazzan Trading Co', 'Bangkok Fruit House',
  'Shanghai Continental Trading', 'Singapore Perishables Pte', 'Milano Moda Srl',
  'Heathrow Cargo Partners Ltd', 'Kuwait Consumer Goods Co',
]
const AGENT_CODES = ['AG-7842', 'AG-9121', 'AG-3390', 'AG-7711', 'AG-8212']

// =====================================================================
// 5 · STATUS BUCKETS — "har tarah k AWB" per the user's checklist.
// =====================================================================
type Bucket = 'BKD' | 'FOH' | 'RCS' | 'MAN' | 'DEP' | 'ARR' | 'NFD' | 'DLV' | 'OFLD' | 'OFLD_PART' | 'TRANSIT' | 'DISC'
const EVENT_CHAIN: Record<Bucket, string[]> = {
  BKD: ['BKD'],
  FOH: ['BKD', 'FOH'],
  RCS: ['BKD', 'FOH', 'RCS'],
  MAN: ['BKD', 'FOH', 'RCS', 'MAN'],
  DEP: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP'],
  ARR: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF'],
  NFD: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD'],
  DLV: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'NFD', 'DLV'],
  OFLD: ['BKD', 'FOH', 'RCS', 'MAN', 'OFLD'],
  OFLD_PART: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP'],
  TRANSIT: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF', 'MAN', 'DEP'],
  DISC: ['BKD', 'FOH', 'RCS', 'MAN', 'DEP', 'ARR', 'RCF'],
}
const PAST_TEMPLATE: Bucket[] = [
  ...Array<Bucket>(14).fill('DLV'),
  ...Array<Bucket>(5).fill('ARR'),
  ...Array<Bucket>(2).fill('NFD'),
  ...Array<Bucket>(4).fill('DEP'),
  ...Array<Bucket>(3).fill('MAN'),
  ...Array<Bucket>(4).fill('RCS'),
  ...Array<Bucket>(4).fill('FOH'),
  ...Array<Bucket>(2).fill('BKD'),
  ...Array<Bucket>(3).fill('OFLD'),
  ...Array<Bucket>(1).fill('OFLD_PART'),
  ...Array<Bucket>(6).fill('TRANSIT'),
  ...Array<Bucket>(2).fill('DISC'),
]
const CURRENT_TEMPLATE: Bucket[] = [
  ...Array<Bucket>(2).fill('DLV'),
  ...Array<Bucket>(4).fill('ARR'),
  ...Array<Bucket>(2).fill('NFD'),
  ...Array<Bucket>(8).fill('DEP'),
  ...Array<Bucket>(8).fill('MAN'),
  ...Array<Bucket>(8).fill('RCS'),
  ...Array<Bucket>(8).fill('FOH'),
  ...Array<Bucket>(4).fill('BKD'),
  ...Array<Bucket>(2).fill('OFLD'),
  ...Array<Bucket>(1).fill('OFLD_PART'),
  ...Array<Bucket>(3).fill('TRANSIT'),
]
const FUTURE_TEMPLATE: Bucket[] = [
  ...Array<Bucket>(30).fill('BKD'),
  ...Array<Bucket>(14).fill('FOH'),
  ...Array<Bucket>(6).fill('RCS'),
]

function monthTemplate(monthStart: Date, monthEnd: Date): Bucket[] {
  if (monthEnd <= NOW) return PAST_TEMPLATE
  if (monthStart <= NOW && NOW <= monthEnd) return CURRENT_TEMPLATE
  return FUTURE_TEMPLATE
}

/** Months 2026-01 .. 2027-01 (13 months × 50 = 650 AWBs). */
function monthWindows(): Array<{ label: string; start: Date; end: Date; template: Bucket[] }> {
  const out: Array<{ label: string; start: Date; end: Date; template: Bucket[] }> = []
  const base = new Date(Date.UTC(2026, 0, 1))
  for (let i = 0; i < 13; i += 1) {
    const start = new Date(base.getFullYear(), base.getMonth() + i, 1)
    const end = new Date(base.getFullYear(), base.getMonth() + i + 1, 1)
    out.push({ label: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`, start, end, template: monthTemplate(start, end) })
  }
  return out
}

// =====================================================================
// MAIN
// =====================================================================
const ms = (n: number) => n * 60_000
const hoursAgoOf = (d: Date, h: number) => new Date(d.getTime() - h * 3_600_000)

interface FlightRec {
  id: string; flightNo: string; origin: string; destination: string
  std: Date; sta: Date; aircraftTypeCode: string; status: string
  maxPayloadKg: number; maxVolumeM3: number; uldPositions: number
  actualOffBlock: Date | null; actualAirborne: Date | null
  actualTouchdown: Date | null; actualOnBlock: Date | null
  movementDelays: string | null
  bookedKg: number
}

function wallMinutes(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(2, 4))
}

async function main() {
  console.log('[seed-fleet] · building the 500-aircraft demo network...')
  const t0 = Date.now()

  // ---------- wipe (children first) ----------
  console.log('  wiping previous flight/AWB dataset...')
  await db.notoc.deleteMany()
  await db.manifest.deleteMany()
  await db.uldAssignment.deleteMany()
  await db.uld.deleteMany()
  await db.claim.deleteMany()
  await db.deliveryOrder.deleteMany()
  await db.discrepancy.deleteMany()
  await db.shipmentEvent.deleteMany()
  await db.messageLog.deleteMany()
  await db.emailNotification.deleteMany()
  await db.oneRecordObject.deleteMany()
  await db.placiSubmission.deleteMany()
  await db.cca.deleteMany()
  // booking + houseAwb carry FK references INTO Awb — they go first (P2003)
  await db.booking.deleteMany()
  await db.houseAwb.deleteMany()
  await db.awbLine.deleteMany()
  await db.otherCharge.deleteMany()
  await db.awb.deleteMany()
  await db.generalInvoiceLine.deleteMany()
  await db.generalInvoice.deleteMany()
  await db.allotment.deleteMany()
  await db.flight.deleteMany()
  await db.schedule.deleteMany()
  await db.aircraftProfilePosition.deleteMany()
  await db.aircraftProfile.deleteMany()
  await db.aircraftType.deleteMany()
  await db.airport.deleteMany()

  // ---------- zones + airports ----------
  for (const z of ZONES) {
    await db.zone.upsert({ where: { code: z.code }, create: z, update: { name: z.name, notes: z.notes } })
  }
  await db.airport.createMany({
    data: AIRPORTS.map((a) => ({ iata: a.iata, name: a.name, city: a.city, country: a.country, timezone: a.tz, zoneCode: a.zone, eCustoms: a.ec })),
  })
  console.log(`  airports: ${AIRPORTS.length} (demo network)`)

  // ---------------- Airlines ----------------
  // AIRLINE MASTER (Admin → Airlines): the operator's own carrier plus the
  // interline partners it handles freight for. The 3-digit AWB accounting
  // prefix (Resolution 600a) of the own carrier matches the seeded AWB stock.
  // IDEMPOTENT: upserts keyed on the designator — safe on every re-run.
  const AIRLINES = [
    { iataCode: CARRIER.code, prefix: '555', name: CARRIER.name, country: 'Pakistan', alliance: 'own fleet', cargo: true, remarks: 'Demo operator · owns AWB stock 555-456xxxx' },
    { iataCode: 'KX', prefix: '222', name: 'Karavan Air Cargo', country: 'Pakistan', alliance: 'interline partner', cargo: true, remarks: 'Domestic trucking + short-haul feeder' },
    { iataCode: 'VV', prefix: '777', name: 'Verde Cargo', country: 'UAE', alliance: 'interline partner', cargo: true, remarks: 'Gulf freighter operator' },
    { iataCode: 'RB', prefix: '888', name: 'Meridian Air', country: 'Germany', alliance: 'block-space partner', cargo: false, remarks: 'EU belly-carrier partner' },
    { iataCode: 'GT', prefix: '666', name: 'AeroGlobal Cargo', country: 'Singapore', alliance: 'interline partner', cargo: true, remarks: 'Far-East freighter partner' },
  ]
  for (const al of AIRLINES) await db.airline.upsert({ where: { iataCode: al.iataCode }, update: {}, create: al })
  console.log(`  airlines: ${AIRLINES.length} (own carrier + interline partners)`)
  const tzOf = new Map(AIRPORTS.map((a) => [a.iata, a.tz]))
  const tz = (iata: string) => tzOf.get(iata) ?? STATION_TZ[iata] ?? 'UTC'

  // ---------- aircraft types + 500-aircraft fleet ----------
  await db.aircraftType.createMany({ data: TYPES.map((t) => ({ code: t.code, name: t.name, maxPayloadKg: t.payload, maxVolumeM3: t.volume, uldPositions: t.positions, allowedUldTypes: JSON.stringify(t.ulds.length ? t.ulds : ['BLK']) })) })
  console.log(`  aircraft types: ${TYPES.length}`)

  // lane weekly-leg load → proportional fleet distribution over 500 tails
  const laneLegs = LANES.map((l) => l.days.length)
  const totalLegs = laneLegs.reduce((s, n) => s + n, 0)
  interface FleetUnit { reg: string; type: TypeSpec; laneIdx: number }
  const fleet: FleetUnit[] = []
  const regSeq = (i: number) => {
    const a = String.fromCharCode(65 + Math.floor(i / 26))
    const b = String.fromCharCode(65 + (i % 26))
    return `XX-C${a}${b}`
  }
  let regIdx = 0
  LANES.forEach((lane, li) => {
    let target = Math.max(2, Math.round((laneLegs[li] / totalLegs) * 520))
    if (regIdx + target > 500) target = 500 - regIdx
    for (let i = 0; i < target; i += 1) {
      const code = lane.pool[i % lane.pool.length]
      fleet.push({ reg: regSeq(regIdx), type: typeByCode.get(code)!, laneIdx: li })
      regIdx += 1
    }
  })
  while (regIdx < 500) {
    const laneIdx = LANES.findIndex((l) => l.pool === FREIGHTER_POOL) + (regIdx % 3)
    const lane = LANES[Math.min(LANES.length - 1, laneIdx < 0 ? 64 : laneIdx)]
    const code = lane.pool[regIdx % lane.pool.length]
    fleet.push({ reg: regSeq(regIdx), type: typeByCode.get(code)!, laneIdx: Math.min(LANES.length - 1, laneIdx) })
    regIdx += 1
  }
  await db.aircraftProfile.createMany({
    data: fleet.map((u) => {
      const lane = LANES[u.laneIdx]
      return {
        code: u.type.code, name: u.type.name, iataCode: u.type.cat === 'CARGO' ? 'F' : u.type.cat === 'COMBI' ? 'Q' : 'P',
        category: u.type.cat, carrierCode: 'SQX', registration: u.reg,
        origin: lane.a, destination: lane.b,
        effectiveFrom: HISTORY_FROM,
        defaultWeightKg: Math.round(u.type.payload * 0.42), defaultVolumeM3: Math.round(u.type.volume * 0.42),
        freeSaleWeightKg: Math.round(u.type.payload * 0.35), freeSaleVolumeM3: Math.round(u.type.volume * 0.35),
        ffrWeightKg: Math.round(u.type.payload * 0.15), ffrVolumeM3: Math.round(u.type.volume * 0.15),
        maxPayloadKg: u.type.payload, maxVolumeM3: u.type.volume,
        overbookWeightPct: 5, overbookVolumePct: 5,
        allowedUldTypes: JSON.stringify(u.type.ulds.length ? u.type.ulds : ['BLK']),
      }
    }),
  })
  console.log(`  fleet: ${fleet.length} aircraft (AircraftProfile registrations XX-C**)`)

  // ---------- ULD fleet ----------
  const uldRows: Array<{ id: string; code: string; type: string; location: string; status: string }> = []
  const uldTypes = [
    { t: 'AKE', n: 200, tare: 65, maxG: 1588, vol: 4.3 },
    { t: 'PMC', n: 110, tare: 110, maxG: 6804, vol: 17.6 },
    { t: 'PAG', n: 60, tare: 105, maxG: 6033, vol: 9.9 },
    { t: 'AMA', n: 30, tare: 250, maxG: 11360, vol: 24.7 },
    { t: 'RKN', n: 20, tare: 210, maxG: 1588, vol: 4.0 },
  ]
  const stationsForUlds = ['LHE', 'KHI', 'ISB', 'DXB', 'JED', 'BKK', 'FRA', 'SIN', 'OPL', 'RUH']
  let uldSerial = 10001
  for (const spec of uldTypes) {
    for (let i = 0; i < spec.n; i += 1) {
      const loc = stationsForUlds[(uldSerial + i) % stationsForUlds.length]
      uldRows.push({ id: nid('uld'), code: `${spec.t}${uldSerial}SQX`, type: spec.t, location: loc, status: rng() < 0.82 ? 'AVAILABLE' : 'IN_USE' })
      uldSerial += 1
    }
  }
  await db.uld.createMany({
    data: uldRows.map((u) => {
      const spec = uldTypes.find((s) => s.t === u.type)!
      return { id: u.id, code: u.code, type: u.type, owner: 'SQX', tareWeightKg: spec.tare, maxGrossWeightKg: spec.maxG, maxVolumeM3: spec.vol, location: u.location, status: u.status }
    }),
  })
  console.log(`  ULD fleet: ${uldRows.length}`)

  // ---------- schedules + flights (01-Jan-2026 → 31-Dec-2027) ----------
  console.log('  expanding schedules to flights...')
  const scheduleRows: Array<{ id: string; flightNo: string; origin: string; destination: string; daysOfWeek: string; stdTime: string; staTime: string; aircraftTypeCode: string; validFrom: Date; validTo: Date; serviceType: string; source: string; depUtcOffset: string | null; arrUtcOffset: string | null }> = []
  const flights: FlightRec[] = []
  const offsetLabel = (iata: string) => {
    const m = -tzOffsetMinutes(new Date(Date.UTC(2026, 0, 15)), tz(iata))
    const sign = m < 0 ? '-' : '+'
    return `${sign}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}${String(Math.abs(m) % 60).padStart(2, '0')}`
  }

  interface LaneDir { lane: LaneSpec; from: string; to: string; flightNo: string; stdWall: number; staWall: number; types: string[]; dirIdx: number }
  const laneDirs: LaneDir[] = []
  let dirNo = 101
  for (const lane of LANES) {
    const blockM = lane.blockMin
    laneDirs.push({ lane, from: lane.a, to: lane.b, flightNo: `SQX${dirNo}`, stdWall: wallMinutes(lane.std), staWall: wallMinutes(lane.std) + blockM, types: lane.pool, dirIdx: dirNo - 101 })
    dirNo += 1
    const retStd = wallMinutes(lane.std) + blockM + 90
    laneDirs.push({ lane, from: lane.b, to: lane.a, flightNo: `SQX${dirNo}`, stdWall: retStd % 1440, staWall: retStd % 1440 + blockM, types: lane.pool, dirIdx: dirNo - 101 })
    dirNo += 1
  }

  for (const d of laneDirs) {
    const days = d.lane.days
    scheduleRows.push({
      id: nid('sch'), flightNo: d.flightNo, origin: d.from, destination: d.to,
      daysOfWeek: days, stdTime: String(Math.floor(d.stdWall / 60)).padStart(2, '0') + String(d.stdWall % 60).padStart(2, '0'),
      staTime: String(Math.floor((d.staWall % 1440) / 60)).padStart(2, '0') + String(d.staWall % 1440 % 60).padStart(2, '0'),
      aircraftTypeCode: d.types[0],
      validFrom: HISTORY_FROM, validTo: SCHEDULE_TO,
      serviceType: d.types.some((t) => typeByCode.get(t)?.cat === 'CARGO') ? 'F' : 'J',
      source: 'SSIM',
      depUtcOffset: offsetLabel(d.from), arrUtcOffset: offsetLabel(d.to),
    })
    // expand: every matching day in the window
    let depIdx = 0
    for (let day = new Date(HISTORY_FROM); day <= SCHEDULE_TO; day.setUTCDate(day.getUTCDate() + 1)) {
      const dow = ((day.getUTCDay() + 6) % 7) + 1 // 1=Mon..7=Sun
      if (!days.includes(String(dow))) continue
      const y = day.getUTCFullYear(); const mo = day.getUTCMonth() + 1; const dd = day.getUTCDate()
      const std = localToUtc(y, mo, dd, Math.floor(d.stdWall / 60), d.stdWall % 60, tz(d.from))
      const arrWall = d.staWall
      const rollover = Math.floor(arrWall / 1440)
      const arrDate = new Date(Date.UTC(y, mo - 1, dd + rollover))
      const sta = localToUtc(arrDate.getUTCFullYear(), arrDate.getUTCMonth() + 1, arrDate.getUTCDate(), Math.floor((arrWall % 1440) / 60), arrWall % 60, tz(d.to))
      const typeCode = d.types[depIdx % d.types.length]
      const t = typeByCode.get(typeCode)!
      depIdx += 1

      let status = 'SCHEDULED'
      let aob: Date | null = null; let aab: Date | null = null; let atd: Date | null = null; let aon: Date | null = null
      let delays: string | null = null
      if (std <= hoursAgoOf(NOW, 12)) {
        status = 'CLOSED'
        aob = new Date(std.getTime() + randInt(3, 14) * ms(1) + ms(randInt(2, 9)))
        aab = new Date(std.getTime() + ms(randInt(11, 22)))
        atd = new Date(sta.getTime() - ms(randInt(6, 15)))
        aon = new Date(sta.getTime() + ms(randInt(4, 12)))
        if (rng() < 0.08) {
          const code = pick(['11', '14', '21', '31', '45', '52', '63', '85'])
          delays = JSON.stringify([{ code, alpha: '', minutes: randInt(10, 75) }])
        }
      } else if (std <= NOW) {
        status = sta <= NOW ? 'ARRIVED' : 'DEPARTED'
        aob = new Date(std.getTime() + ms(6))
        aab = new Date(std.getTime() + ms(16))
        if (sta <= NOW) { atd = new Date(sta.getTime() - ms(9)); aon = new Date(sta.getTime() + ms(5)) }
      } else if (std.getTime() - NOW.getTime() < 90 * ms(1)) {
        status = 'BOARDING'
      }

      flights.push({
        id: nid('flt'), flightNo: d.flightNo, origin: d.from, destination: d.to, std, sta,
        aircraftTypeCode: typeCode, status,
        maxPayloadKg: t.payload, maxVolumeM3: t.volume, uldPositions: t.positions,
        actualOffBlock: aob, actualAirborne: aab, actualTouchdown: atd, actualOnBlock: aon,
        movementDelays: delays, bookedKg: 0,
      })
    }
  }
  flights.sort((x, y) => x.std.getTime() - y.std.getTime())
  console.log(`  schedules: ${scheduleRows.length} directions · flights: ${flights.length}`)
  for (let i = 0; i < scheduleRows.length; i += 500) await db.schedule.createMany({ data: scheduleRows.slice(i, i + 500) })
  for (let i = 0; i < flights.length; i += 800) {
    await db.flight.createMany({ data: flights.slice(i, i + 800).map((f) => ({
      id: f.id, flightNo: f.flightNo, origin: f.origin, destination: f.destination, std: f.std, sta: f.sta,
      aircraftTypeCode: f.aircraftTypeCode, serviceType: typeByCode.get(f.aircraftTypeCode)?.cat === 'CARGO' ? 'F' : 'J',
      status: f.status, maxPayloadKg: f.maxPayloadKg, maxVolumeM3: f.maxVolumeM3, uldPositions: f.uldPositions,
      actualOffBlock: f.actualOffBlock, actualAirborne: f.actualAirborne, actualTouchdown: f.actualTouchdown, actualOnBlock: f.actualOnBlock,
      movementDelays: f.movementDelays, scheduleId: null,
    })) })
  }

  // lane → flights index (for AWB allocation + transit chains)
  const flightsByLane = new Map<string, FlightRec[]>()
  for (const f of flights) {
    const key = `${f.origin}-${f.destination}`
    const list = flightsByLane.get(key) ?? []
    list.push(f)
    flightsByLane.set(key, list)
  }
  for (const list of flightsByLane.values()) list.sort((x, y) => x.std.getTime() - y.std.getTime())

  // ---------- rates: extend validity across the whole schedule horizon ----------
  await db.rate.updateMany({ data: { validTo: new Date('2027-12-31T23:59:59Z') } })
  await db.contractRate.updateMany({ data: { validTo: new Date('2027-12-31T23:59:59Z') } })

  // two extra agents for the expanded network
  const agentRavi = await db.participant.upsert({
    where: { code: 'AG-7711' },
    create: { code: 'AG-7711', name: 'Ravi Agro Exports', type: 'AGENT', contactName: 'Farhan Raza', email: 'farhan@raviagro.example', phone: '+92 302 555 0100', city: 'Karachi', country: 'Pakistan', cassAgent: true, cassId: '3155771', branchCode: '4014', currency: 'USD', creditLimit: 42000, loyaltyScore: 69, signedEdiAgreement: true },
    update: {},
  })
  const agentPesh = await db.participant.upsert({
    where: { code: 'AG-8212' },
    create: { code: 'AG-8212', name: 'Peshawar Handicrafts Co.', type: 'AGENT', contactName: 'Adnan Yusufzai', email: 'adnan@peshawarhandicrafts.example', phone: '+92 311 555 0100', city: 'Peshawar', country: 'Pakistan', cassAgent: false, currency: 'PKR', creditLimit: 12000, loyaltyScore: 55 },
    update: {},
  })
  void agentRavi; void agentPesh
  const agents = await db.participant.findMany({ where: { type: 'AGENT' }, select: { id: true, code: true, name: true, email: true } })
  const agentByCode = new Map(agents.map((a) => [a.code, a]))

  // ---------- AWB stock for the fleet serials ----------
  const fleetStock = await db.awbStock.upsert({
    where: { id: (await db.awbStock.findFirst({ where: { rangeStart: '4561000' } }))?.id ?? 'seed-fleet-stock' },
    create: { id: 'seed-fleet-stock', prefix: '555', rangeStart: '4561000', rangeEnd: '4562999', nextSerial: '4561000', status: 'IN_USE' },
    update: { nextSerial: '4561000', status: 'IN_USE' },
  })
  void fleetStock

  // ============================================================
  // AWBs — 50 per month × 13 months (Jan-2026 → Jan-2027) = 650
  // ============================================================
  console.log('  generating AWBs (50/month × 13 months)...')
  const rateRows = await db.rate.findMany({ where: { active: true } })
  const contractRows = await db.contractRate.findMany({ where: { active: true } })
  function ratesFor(origin: string, destination: string, commodity: string, participantId: string | null): RateEntry[] {
    const rows = rateRows.filter((r) => r.commodityCode === commodity || r.commodityCode === 'GEN')
      .filter((r) => (r.origin === '*' || r.origin === origin) && (r.destination === '*' || r.destination === destination))
    const rates: RateEntry[] = rows.map((r) => ({ rateType: r.rateType as RateEntry['rateType'], weightBreakKg: r.weightBreakKg, rate: r.rate, currency: r.currency }))
    const contracts = contractRows.filter((c) => c.participantId === participantId && (c.origin === origin) && (c.destination === destination) && (c.commodityCode === commodity || c.commodityCode === 'GEN'))
    if (contracts.length) {
      // contract rate + the general M/N floor (rateShipment needs an N row)
      return [...contracts.map((c) => ({ rateType: c.rateType as RateEntry['rateType'], weightBreakKg: c.weightBreakKg, rate: c.rate, currency: c.currency })), ...rates.filter((r) => r.rateType === 'M' || r.rateType === 'N')]
    }
    return rates
  }

  interface AwbRow { id: string; number: string; origin: string; destination: string; pieces: number; chargeableWeightKg: number; bucket: Bucket; status: string; flight: FlightRec | null }
  const createdAwbs: AwbRow[] = []
  const eventsBatch: Array<{ id: string; awbId: string; status: string; station: string; eventTime: Date; remarks: string | null; fsuMessageId: string | null }> = []
  const messagesBatch: Array<{ id: string; direction: string; messageType: string; standard: string; channel: string; reference: string | null; awbNumber: string | null; flightNo: string | null; status: string; content: string; createdAt: Date }> = []
  const bookingsBatch: Array<{ id: string; reference: string; participantId: string; flightId: string | null; origin: string; destination: string; pieces: number; grossWeightKg: number; volumeM3: number; commodityCode: string; commodityDescription: string; specialHandlingCodes: string; status: string; paymentTerms: string; awbId: string | null; isDgr: boolean; createdAt: Date }> = []
  const uldAssignmentsBatch: Array<{ id: string; uldId: string; flightId: string; awbId: string; position: string | null; pieces: number; weightKg: number; volumeM3: number; shc: string; buildUpStatus: string; createdAt: Date }> = []
  const discrepancies: Array<{ reference: string; awbId: string | null; flightNo: string | null; station: string; type: string; piecesAffected: number; description: string; status: string; resolution: string | null; reportedBy: string | null; createdAt: Date }> = []
  const houseRows: Array<{ id: string; number: string; masterAwbId: string; forwarderCode: string; pieces: number; grossWeightKg: number; volumeM3: number; shipperName: string; consigneeName: string; commodityDescription: string; status: string }> = []
  const awbsCreate: Array<Record<string, unknown>> = []
  const awbLinesBatch: Array<{ id: string; awbId: string; lineNo: number; pieces: number; weightCode: string; grossWeightKg: number; rateClass: string; commodityItemNo: string; chargeableWeightKg: number; ratePerKg: number; total: number; natureOfGoods: string; hsCode: string; dimensions: string; createdAt: Date }> = []
  const otherChargesBatch: Array<{ id: string; awbId: string; code: string; description: string; amount: number; dueTo: string; paymentTerms: string; createdAt: Date }> = []
  const doRows: Array<Record<string, unknown>> = []
  const invoiceRows: Array<Record<string, unknown> & { lines: Array<Record<string, unknown>> }> = []
  const claimRows: Array<Record<string, unknown>> = []

  let awbSerial = 4561000
  let bSeq = 1000
  let discSeq = 1
  let doSeq = 1
  let giSeq = 1
  let clmSeq = 1
  let transitCount = 0
  let uldCursor = 0
  const STATION_EVENT_MAP: Record<string, string> = { DEP: 'ORIG', ARR: 'DEST', RCF: 'DEST', NFD: 'DEST', DLV: 'DEST' }

  function nextAwbNumber(): string {
    const parts = buildAwbNumber('555', String(awbSerial))
    awbSerial += 1
    return parts.number
  }
  function nextUld(): { id: string; code: string; type: string } {
    const u = uldRows[uldCursor % uldRows.length]
    uldCursor += 1
    return u
  }
  function eventStation(status: string, origin: string, destination: string): string {
    const side = STATION_EVENT_MAP[status] ?? 'ORIG'
    return side === 'DEST' ? destination : origin
  }
  function eventOffsetFor(status: string, flight: FlightRec): { at: Date; ref: string } {
    switch (status) {
      case 'BKD': return { at: hoursAgoOf(flight.std, 72), ref: `BKD ${flight.flightNo}` }
      case 'FOH': return { at: hoursAgoOf(flight.std, 48), ref: `FOH ${flight.flightNo}` }
      case 'RCS': return { at: hoursAgoOf(flight.std, 30), ref: `RCS ${flight.flightNo}` }
      case 'MAN': return { at: hoursAgoOf(flight.std, 8), ref: `MAN ${flight.flightNo}` }
      case 'DEP': return { at: flight.std, ref: `DEP ${flight.flightNo}` }
      case 'ARR': return { at: flight.sta, ref: `ARR ${flight.flightNo}` }
      case 'RCF': return { at: new Date(flight.sta.getTime() + ms(95)), ref: `RCF ${flight.flightNo}` }
      case 'NFD': return { at: new Date(flight.sta.getTime() + 5 * 3_600_000), ref: `NFD ${flight.flightNo}` }
      case 'DLV': return { at: new Date(flight.sta.getTime() + 26 * 3_600_000), ref: `DLV ${flight.flightNo}` }
      case 'OFLD': return { at: hoursAgoOf(flight.std, 6), ref: `OFLD ${flight.flightNo}` }
      default: return { at: flight.std, ref: '' }
    }
  }

  // AWB sizing by aircraft category ("route-wise payload use")
  function sizeShipment(typeCode: string): { pieces: number; gross: number; vol: number } {
    const t = typeByCode.get(typeCode)!
    if (t.cat === 'CARGO' || t.cat === 'COMBI') {
      const gross = rand(900, Math.max(1500, t.payload * 0.28))
      const pieces = Math.max(2, Math.round(gross / rand(60, 160)))
      return { pieces, gross, vol: gross / rand(160, 300) }
    }
    if (t.payload > 20000) {
      const gross = rand(280, Math.max(600, t.payload * 0.12))
      const pieces = Math.max(1, Math.round(gross / rand(40, 120)))
      return { pieces, gross, vol: gross / rand(150, 320) }
    }
    const gross = rand(35, Math.max(120, t.payload * 0.28))
    const pieces = Math.max(1, Math.round(gross / rand(15, 60)))
    return { pieces, gross, vol: gross / rand(140, 320) }
  }

  const months = monthWindows()
  for (const month of months) {
    const isCurrent = month.start <= NOW && NOW <= month.end
    // CURRENT month: concentrate AWBs around NOW so the movement board
    // (± 48 h default) shows real cargo on its legs — the rest of the
    // months spread across the whole month window.
    const monthAll = flights.filter((f) => f.std >= month.start && f.std < month.end && f.origin !== f.destination)
    const nearNow = monthAll.filter((f) => f.std >= new Date(NOW.getTime() - 72 * 36e5) && f.std <= new Date(NOW.getTime() + 120 * 36e5))
    const monthFlights = isCurrent && nearNow.length >= 30 ? nearNow : monthAll
    const poolFrom = isCurrent && nearNow.length >= 30 ? new Date(NOW.getTime() - 72 * 36e5) : month.start
    const poolTo = isCurrent && nearNow.length >= 30 ? new Date(NOW.getTime() + 120 * 36e5) : month.end
    if (monthFlights.length === 0) continue
    let fCursor = Math.floor(rng() * monthFlights.length)
    const stride = Math.max(1, Math.floor(monthFlights.length / (month.template.length + 2)))
    for (const bucket of month.template) {
      // ---- pick the primary flight (payload-aware rotation) ----
      let flight: FlightRec | null = null
      for (let tries = 0; tries < 60; tries += 1) {
        const cand = monthFlights[fCursor % monthFlights.length]
        fCursor += stride
        if (cand.bookedKg < cand.maxPayloadKg * 0.82) { flight = cand; break }
      }
      if (!flight) flight = monthFlights[(fCursor += stride) % monthFlights.length]

      // ---- transit? two legs on the hub backbone ----
      let leg2: FlightRec | null = null
      let awbDest = flight.destination
      if (bucket === 'TRANSIT') {
        const chain = TRANSIT_CHAINS[transitCount % TRANSIT_CHAINS.length]
        transitCount += 1
        const leg1List = flightsByLane.get(`${chain.a}-${chain.hub}`) ?? []
        // prefer a leg-1 departing shortly AHEAD of now so the connecting
        // cargo sits inside the movement board's forward window
        const soonFrom = new Date(NOW.getTime() + 2 * 3_600_000)
        const soonTo = new Date(NOW.getTime() + 30 * 3_600_000)
        const l1 = leg1List.find((f) => f.std >= soonFrom && f.std <= soonTo && f.bookedKg < f.maxPayloadKg * 0.8)
          ?? leg1List.find((f) => f.std >= poolFrom && f.std < poolTo && f.bookedKg < f.maxPayloadKg * 0.8)
        const l2List = flightsByLane.get(`${chain.hub}-${chain.c}`) ?? []
        const l2 = l1 ? l2List.find((f) => f.std > new Date(l1.sta.getTime() + ms(120)) && f.std < new Date(l1.sta.getTime() + 40 * 3_600_000) && f.bookedKg < f.maxPayloadKg * 0.8) : undefined
        if (l1 && l2) { flight = l1; leg2 = l2; awbDest = chain.c }
        else { flight = monthFlights[(fCursor += stride) % monthFlights.length]; awbDest = flight.destination }
      }

      // ---- commodity + sizing ----
      const commodity = bucket === 'OFLD' || bucket === 'OFLD_PART' ? COMMODITIES[randInt(0, 5)] : pick(COMMODITIES)
      const sz = sizeShipment(flight.aircraftTypeCode)
      const pieces = sz.pieces
      const gross = sz.gross
      const vol = sz.vol
      const cw = calculateChargeableWeight(gross, vol)
      const chargeable = Math.max(cw.chargeableWeight, 25)
      // "jo space available hu us ko use kro" — record the booked payload
      // against the flight so the next AWB sees the remaining capacity
      flight.bookedKg += chargeable

      const agent = agentByCode.get(pick(AGENT_CODES)) ?? agents[0]
      const shipper = pick(SHIPPERS)
      const consignee = pick(CONSIGNEES)
      const number = nextAwbNumber()
      const id = nid('awb')
      const createdAt = hoursAgoOf(flight.std, 78)
      const payTerms = rng() < 0.72 ? 'PREPAID' : 'COLLECT'
      const rating = rateShipment({
        chargeableWeight: chargeable,
        rates: ratesFor(flight.origin, awbDest, commodity.code, agent.id),
        declaredValueForCarriage: rng() < 0.25 ? Math.round(gross * rand(2, 9)) : 0,
        dueAgent: 15,
        dueCarrier: 5,
      })
      const isDgr = Boolean(commodity.dgr)
      const status = bucket === 'OFLD' ? 'OFLD' : bucket === 'TRANSIT' && !leg2 ? 'DEP' : EVENT_CHAIN[bucket][EVENT_CHAIN[bucket].length - 1]

      createdAwbs.push({ id, number, origin: flight.origin, destination: awbDest, pieces, chargeableWeightKg: chargeable, bucket, status, flight })

      // ---- booking (links AWB ↔ flight; CONFIRMED / COMPLETED) ----
      bookingsBatch.push({
        id: nid('bkg'), reference: bookingRef(bSeq++), participantId: agent.id,
        flightId: flight.id, origin: flight.origin, destination: awbDest,
        pieces, grossWeightKg: gross, volumeM3: vol,
        commodityCode: commodity.code, commodityDescription: commodity.desc,
        specialHandlingCodes: commodity.shc,
        status: status === 'DLV' ? 'COMPLETED' : 'CONFIRMED',
        paymentTerms: payTerms,
        awbId: id, isDgr,
        createdAt,
      })

      // ---- AWB row (IATA Resolution 600a fields) ----
      awbsCreate.push({
        id, number,
        airlinePrefix: '555', serialNumber: String(awbSerial - 1).padStart(7, '0'), checkDigit: Number(number.slice(-1)),
        origin: flight.origin, destination: awbDest,
        agentId: agent.id,
        shipperName: shipper, shipperAddress: `${flight.origin} Cargo Village`,
        consigneeName: consignee, consigneeAddress: awbDest,
        pieces, grossWeightKg: gross, volumeM3: vol,
        chargeableWeightKg: chargeable, volumetricWeightKg: cw.volumetricWeightKg,
        commodityCode: commodity.code, specialHandlingCodes: commodity.shc,
        declaredValueCarriage: rating.valuationCharge > 0 ? Math.round(gross * rand(2, 9)) : 0,
        currency: rating.currency,
        weightCharge: rating.weightCharge, valuationCharge: rating.valuationCharge,
        otherChargesDueAgent: rating.otherChargesDueAgent, otherChargesDueCarrier: rating.otherChargesDueCarrier,
        totalCharge: rating.totalCharge,
        paymentTerms: payTerms,
        status, isDgr,
        dgrDetails: isDgr && commodity.dgr ? JSON.stringify({ unNumber: commodity.dgr.un, properShippingName: commodity.dgr.name, hazardClass: commodity.dgr.cls, packingGroup: commodity.dgr.pg, pieces }) : null,
        createdAt, updatedAt: new Date(Math.max(createdAt.getTime(), flight.sta.getTime())),
        issuingCarrierName: 'SkyCargo Express',
        issuingCarrierAddress: 'Allama Iqbal Intl. Airport, Lahore 54000, Pakistan',
        shipperAccountNumber: `ACC-${randInt(1000, 9999)}`,
        consigneeAccountNumber: `CNS-${randInt(1000, 9999)}`,
        agentName: agent.name, agentCity: flight.origin, agentIataCode: rng() < 0.5 ? '78420011' : '91210042',
        agentAccountNumber: `AG-${randInt(7000, 7999)}`,
        requestedRouting: leg2 ? `VIA ${leg2.origin}` : '',
        accountingInformation: payTerms === 'PREPAID' ? 'FREIGHT PREPAID' : 'FREIGHT COLLECT',
        routingTo1: leg2 ? leg2.origin : awbDest, routingBy1: 'SQX',
        routingTo2: leg2 ? awbDest : '', routingBy2: '',
        routingAirportOfDest: awbDest,
        chargesCode: payTerms === 'COLLECT' ? 'CC' : 'PP',
        awbFlightNo: flight.flightNo, awbFlightDate: flight.std,
        executionDate: createdAt, executionPlace: flight.origin,
        shipperSignature: 'SHIPPER/AGENT SIGNATURE ON FILE', carrierSignature: 'SKYCARGO EXPRESS CARGO OFFICE',
        slacPieces: pieces, rcvPieces: pieces, rcvWeightKg: gross, rcvVolumeM3: vol,
        securityStatus: 'SCR', xrayDone: true, dgrChecked: isDgr, unCount: isDgr ? 1 : null,
        screeningMethods: isDgr ? 'XRAY,PHYSICAL' : 'XRAY',
        acceptedLocation: `${flight.origin}-WH1`, acceptedAt: hoursAgoOf(flight.std, 30), acceptedBy: 'gha.lhe',
        ociData: JSON.stringify([
          { line: `CUS/${flight.origin} EXPORT DECLARATION ${month.label}-${randInt(10000, 99999)}`, type: 'CUS', info: '' },
          { line: 'SRC/SC SECURED CARGO', type: 'SRC', info: number },
        ]),
      })
      // Box 22A-22L rating line (createMany batch, no nested create)
      awbLinesBatch.push({
        id: nid('lin'), awbId: id, lineNo: 1, pieces,
        weightCode: 'K', grossWeightKg: gross,
        rateClass: rating.appliedRateType, commodityItemNo: rating.appliedWeightBreak ? String(rating.appliedWeightBreak) : '',
        chargeableWeightKg: chargeable, ratePerKg: rating.ratePerKg ?? 0, total: rating.weightCharge,
        natureOfGoods: commodity.desc.toUpperCase(), hsCode: commodity.hs,
        dimensions: `80x60x${randInt(35, 95)} cm x ${pieces}`,
        createdAt,
      })
      // Boxes 15-18 other charges
      otherChargesBatch.push(
        { id: nid('oc'), awbId: id, code: 'XT', description: 'Fuel surcharge (FSC)', amount: Math.round(chargeable * 0.25 * 100) / 100, dueTo: 'C', paymentTerms: payTerms, createdAt },
        { id: nid('oc'), awbId: id, code: 'SC', description: 'Security charge', amount: 8, dueTo: 'C', paymentTerms: 'PREPAID', createdAt },
      )
      // FWB out message
      const fwb = buildFwbMessage({
        awbNumber: number, origin: flight.origin, destination: awbDest,
        shipper: { name: shipper }, consignee: { name: consignee },
        pieces, grossWeightKg: gross, chargeableWeightKg: chargeable,
        commodityCode: commodity.code, commodityDescription: commodity.desc,
        paymentTerms: payTerms as 'PREPAID' | 'COLLECT', currency: rating.currency,
        weightCharge: rating.weightCharge, valuationCharge: rating.valuationCharge,
      })
      messagesBatch.push({ id: nid('msg'), direction: 'OUT', messageType: 'FWB', standard: 'CIMP', channel: 'SITA', reference: number, awbNumber: number, flightNo: null, status: 'SENT', content: fwb, createdAt })

      // ---- FSU event chain + messages ----
      const chainStatuses = EVENT_CHAIN[bucket]
      for (const st of chainStatuses) {
        const { at, ref } = eventOffsetFor(st, flight)
        const station = eventStation(st, flight.origin, awbDest)
        const fsu = buildFsuMessage({ status: st as never, awbNumber: number, station, eventTime: at, flightNo: flight.flightNo, pieces, weightKg: gross })
        const mid = nid('msg')
        messagesBatch.push({ id: mid, direction: 'OUT', messageType: 'FSU', standard: 'CIMP', channel: 'SITA', reference: number, awbNumber: number, flightNo: flight.flightNo, status: 'SENT', content: fsu, createdAt: at })
        eventsBatch.push({ id: nid('evt'), awbId: id, status: st, station, eventTime: at, remarks: ref, fsuMessageId: mid })
      }

      // ---- ULD build-ups (every AWB physically handled: RCS and beyond) ----
      if (bucket !== 'BKD' && bucket !== 'FOH') {
        const nUlts = Math.min(6, Math.max(1, Math.ceil(chargeable / 1500)))
        const perPcs = Math.max(1, Math.ceil(pieces / nUlts))
        const perKg = gross / nUlts
        const perVol = vol / nUlts
        for (let ui = 0; ui < nUlts; ui += 1) {
          const u = nextUld()
          uldAssignmentsBatch.push({
            id: nid('ua'), uldId: u.id, flightId: flight.id, awbId: id,
            position: ui === 0 ? `1${ui + 1}L` : `${ui + 1}L`, pieces: perPcs, weightKg: Math.round(perKg * 10) / 10, volumeM3: Math.round(perVol * 10) / 10,
            shc: commodity.shc, buildUpStatus: chainStatuses.includes('DEP') ? 'LOADED' : 'BUILT', createdAt,
          })
        }
        // transit: the remainder is re-built onto the next leg at the hub
        if (leg2) {
          const u2 = nextUld()
          uldAssignmentsBatch.push({ id: nid('ua'), uldId: u2.id, flightId: leg2.id, awbId: id, position: '2L', pieces, weightKg: Math.round(gross * 10) / 10, volumeM3: Math.round(vol * 10) / 10, shc: commodity.shc, buildUpStatus: 'LOADED', createdAt: leg2.std })
          leg2.bookedKg += chargeable
        }
      }

      // ---- OFFLOADS (full shipment off the flight) + discrepancy ----
      if (bucket === 'OFLD') {
        discrepancies.push({
          reference: discrepancyRef(discSeq++), awbId: id, flightNo: flight.flightNo,
          station: flight.origin, type: 'OFFLOAD', piecesAffected: pieces,
          description: `Full shipment offloaded from ${flight.flightNo} ${flight.origin}-${flight.destination} · space limit at build-up (${Math.round(chargeable)} kg CHW). Re-manifest on next departure.`,
          status: rng() < 0.5 ? 'OPEN' : 'INVESTIGATING', resolution: null, reportedBy: 'gha.lhe',
          createdAt: hoursAgoOf(flight.std, 6),
        })
        const reflight = (flightsByLane.get(`${flight.origin}-${flight.destination}`) ?? [])
          .find((f) => f.std > flight.std && f.std < new Date(flight.std.getTime() + 72 * 3_600_000))
        if (reflight) {
          const u = nextUld()
          uldAssignmentsBatch.push({ id: nid('ua'), uldId: u.id, flightId: reflight.id, awbId: id, position: '3L', pieces, weightKg: Math.round(gross * 10) / 10, volumeM3: Math.round(vol * 10) / 10, shc: commodity.shc, buildUpStatus: 'PLANNED', createdAt: reflight.std })
          reflight.bookedKg += chargeable
        }
      }

      // ---- PARTIAL offload: remainder flows on a later flight ----
      if (bucket === 'OFLD_PART') {
        const offPieces = Math.max(1, Math.floor(pieces / 2))
        discrepancies.push({
          reference: discrepancyRef(discSeq++), awbId: id, flightNo: flight.flightNo,
          station: flight.origin, type: 'OFFLOAD', piecesAffected: offPieces,
          description: `Part shipment offloaded: ${offPieces} of ${pieces} pieces off ${flight.flightNo} at ${flight.origin} (overbook). Remainder re-manifested on the next departure.`,
          status: 'RESOLVED', resolution: `Offloaded ${offPieces} pcs re-manifested on next SQX departure · ${pieces - offPieces} pcs travelled as booked.`,
          reportedBy: 'gha.lhe', createdAt: hoursAgoOf(flight.std, 6),
        })
        const reflight = (flightsByLane.get(`${flight.origin}-${flight.destination}`) ?? [])
          .find((f) => f.std > flight.std && f.std < new Date(flight.std.getTime() + 72 * 3_600_000))
        if (reflight) {
          const u = nextUld()
          uldAssignmentsBatch.push({ id: nid('ua'), uldId: u.id, flightId: reflight.id, awbId: id, position: '4L', pieces: offPieces, weightKg: Math.round((gross / pieces) * offPieces * 10) / 10, volumeM3: Math.round((vol / pieces) * offPieces * 10) / 10, shc: commodity.shc, buildUpStatus: 'PLANNED', createdAt: reflight.std })
          reflight.bookedKg += chargeable / 2
        }
      }

      // ---- discrepancy cases (SHORT / DAMAGE / OVER / MISMATCH at destination) ----
      if (bucket === 'DISC') {
        const dType = pick(['SHORT', 'DAMAGE', 'OVER', 'MISMATCH'] as const)
        const aff = dType === 'OVER' ? randInt(1, 2) : Math.max(1, Math.floor(pieces * rand(0.05, 0.3)))
        discrepancies.push({
          reference: discrepancyRef(discSeq++), awbId: id, flightNo: flight.flightNo,
          station: flight.destination, type: dType, piecesAffected: aff,
          description: dType === 'SHORT' ? `${aff} piece(s) short on breakdown at ${flight.destination} vs manifest · SPD raised to ${flight.origin}.`
            : dType === 'DAMAGE' ? `${aff} carton(s) water-damaged on arrival ${flight.destination} · photos on file, survey requested.`
            : dType === 'OVER' ? `${aff} unidentified piece(s) found on breakdown · probable short-shipped consignment from ${flight.origin}.`
            : `Piece count mismatch manifest vs physical: manifest ${pieces}, received ${Math.max(1, pieces - aff)}. Recheck at ${flight.destination} warehouse.`,
          status: pick(['OPEN', 'INVESTIGATING', 'RESOLVED'] as const),
          resolution: null, reportedBy: 'gha.lhe',
          createdAt: new Date(flight.sta.getTime() + 2 * 3_600_000),
        })
      }

      // ---- warehouse charges: delivery order + general invoice for a
      //      slice of the delivered AWBs (user spec: "warehouse charges") ----
      if (bucket === 'DLV' && rng() < 0.55) {
        const whc = Math.round(rand(15, 95))
        const isPartial = rng() < 0.18
        const relPieces = isPartial ? Math.max(1, pieces - randInt(1, 3)) : pieces
        doRows.push({
          id: nid('do'), doNumber: deliveryRef(doSeq++), awbId: id,
          consigneeName: consignee, consigneeCode: null, piecesReleased: relPieces,
          isPartial, chargesCollected: payTerms === 'COLLECT' ? Math.round(rating.totalCharge * 100) / 100 : 0,
          warehouseCharges: whc, status: 'RELEASED',
          releasedAt: new Date(flight.sta.getTime() + 27 * 3_600_000), releasedBy: 'gha.lhe',
          podName: pick(['M. Iqbal', 'S. Khan', 'A. Mehmood', 'R. Fatima', 'J. Durrani']),
          podIdType: pick(['CNIC', 'COMPANY_ID'] as const), podIdNumber: String(randInt(31101, 42599)) + '-' + String(randInt(1000000, 9999999)) + '-' + String(randInt(1, 9)),
          podVehicle: `${pick(['LES', 'KHI', 'ISB'])}-${randInt(1000, 9999)}`,
          podCapturedAt: new Date(flight.sta.getTime() + 27 * 3_600_000),
          podRemarks: 'POD captured at warehouse gate · signature on file', remarks: null, createdAt: flight.sta,
        })
        const currencyPKR = agent.id === (agentByCode.get('AG-3390')?.id ?? '') || agent.id === (agentByCode.get('AG-8212')?.id ?? '')
        const whcPkr = Math.round(whc * 280)
        invoiceRows.push({
          id: nid('gi'), invoiceNo: `GI-${flight.sta.getFullYear()}-${String(giSeq++).padStart(5, '0')}`,
          station: flight.destination, currency: currencyPKR ? 'PKR' : 'USD', invoiceType: 'WAREHOUSE',
          invoiceDate: new Date(flight.sta.getTime() + 26 * 3_600_000), dueDate: new Date(flight.sta.getTime() + 26 * 3_600_000 + 14 * 86_400_000),
          participantId: agent.id, awbNumber: number, customerRef: `IMP CRC ${month.label}`,
          invoiceTo: agent.name, excludeTax: false, taxPct: currencyPKR ? 5 : 0, office: 'WH',
          remarks: `Import warehouse handling · AWB ${number} · storage 1-2 days + DO charges`,
          status: rng() < 0.7 ? 'PAID' : 'OPEN', paidAt: null, deliveryOrderId: null, createdAt: flight.sta,
          lines: [
            { id: nid('gil'), invoiceId: '', product: 'WHC', description: `Warehouse handling import · ${relPieces} pcs`, quantity: 1, unitPrice: currencyPKR ? whcPkr : whc, amount: currencyPKR ? whcPkr : whc, calcSign: '+', taxPct: 0, seq: 0 },
            { id: nid('gil'), invoiceId: '', product: 'STC', description: 'Storage days 1-2', quantity: 2, unitPrice: currencyPKR ? 750 : 3, amount: currencyPKR ? 1500 : 6, calcSign: '+', taxPct: 0, seq: 1 },
            { id: nid('gil'), invoiceId: '', product: 'DOC', description: 'Documentation & DO fee', quantity: 1, unitPrice: currencyPKR ? 500 : 2, amount: currencyPKR ? 500 : 2, calcSign: '+', taxPct: 0, seq: 2 },
          ],
        })
      }

      // ---- damage claims ride the DAMAGE discrepancy cases ----
      if (bucket === 'DISC' && rng() < 0.35) {
        claimRows.push({
          id: nid('clm'), reference: claimRef(clmSeq++), awbId: id,
          type: 'DAMAGE', claimedAmount: Math.round(rand(300, 3200) * 100) / 100, settledAmount: null,
          currency: 'USD', status: pick(['OPEN', 'UNDER_REVIEW'] as const),
          description: `Cargo damage claim after arrival ${flight.destination} · survey pending with ${agent.name}.`,
          createdAt: new Date(flight.sta.getTime() + 3 * 86_400_000), updatedAt: new Date(flight.sta.getTime() + 3 * 86_400_000),
        })
      }
    }
  }

  // ---- House AWBs (consolidations on FOH/MAN/DEP masters) ----
  const consolidationMasters = createdAwbs.filter((a) => ['FOH', 'MAN', 'DEP', 'DLV'].includes(a.bucket))
  let hSeq = 88001
  for (const master of consolidationMasters) {
    if (houseRows.length >= 18) break
    const nChildren = randInt(2, 3)
    for (let ci = 0; ci < nChildren; ci += 1) {
      const hPieces = randInt(2, 14)
      const hGross = rand(40, 480)
      houseRows.push({
        id: nid('hawb'), number: `FTL-${hSeq++}`, masterAwbId: master.id,
        forwarderCode: pick(['AG-7842', 'AG-9121', 'AG-7711']), pieces: hPieces, grossWeightKg: Math.round(hGross * 10) / 10,
        volumeM3: Math.round((hGross / 200) * 10) / 10,
        shipperName: pick(SHIPPERS), consigneeName: pick(CONSIGNEES),
        commodityDescription: pick(['Leather garments', 'Sports goods', 'Textile samples', 'Surgical instruments', 'Mixed general cargo']),
        status: master.bucket === 'DLV' ? 'DELIVERED' : master.bucket === 'DEP' ? 'CONSOLIDATED' : master.bucket === 'MAN' ? 'CONSOLIDATED' : 'RECEIVED',
      })
    }
    const masterHouses = houseRows.filter((h) => h.masterAwbId === master.id)
    if (masterHouses.length) {
      messagesBatch.push({
        id: nid('msg'), direction: 'OUT', messageType: 'FHL', standard: 'CIMP', channel: 'SITA',
        reference: master.number, awbNumber: master.number, flightNo: master.flight?.flightNo ?? null, status: 'SENT',
        content: buildFhlMessage({ masterAwbNumber: master.number, origin: master.origin, destination: master.destination, houses: masterHouses.map((h) => ({ number: h.number, pieces: h.pieces, grossWeightKg: h.grossWeightKg, shipperName: h.shipperName, consigneeName: h.consigneeName })) }),
        createdAt: master.flight?.std ?? new Date(),
      })
    }
  }

  // ============================================================
  // WRITE EVERYTHING (createMany batches)
  // ============================================================
  console.log('  writing to the database...')
  const chunk = <T,>(arr: T[], n: number): T[][] => {
    const out: T[][] = []
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
    return out
  }
  for (const c of chunk(awbsCreate as never as Array<Record<string, unknown>>, 400)) await db.awb.createMany({ data: c as never })
  for (const c of chunk(awbLinesBatch, 800)) await db.awbLine.createMany({ data: c })
  for (const c of chunk(otherChargesBatch, 800)) await db.otherCharge.createMany({ data: c })
  for (const c of chunk(bookingsBatch, 500)) await db.booking.createMany({ data: c })
  for (const c of chunk(eventsBatch, 800)) await db.shipmentEvent.createMany({ data: c })
  for (const c of chunk(messagesBatch, 800)) await db.messageLog.createMany({ data: c })
  for (const c of chunk(uldAssignmentsBatch, 600)) await db.uldAssignment.createMany({ data: c })
  for (const c of chunk(discrepancies, 300)) await db.discrepancy.createMany({ data: c })
  for (const c of chunk(houseRows, 300)) await db.houseAwb.createMany({ data: c })
  for (const c of chunk(doRows as never as Array<Record<string, unknown>>, 300)) await db.deliveryOrder.createMany({ data: c as never })
  for (const c of chunk(claimRows as never as Array<Record<string, unknown>>, 300)) await db.claim.createMany({ data: c as never })

  // general invoices: header rows first, then lines mapped to their invoice id
  const invoiceHeaders = invoiceRows.map((inv) => {
    const { lines, ...head } = inv
    void lines
    return head
  })
  for (const c of chunk(invoiceHeaders as never as Array<Record<string, unknown>>, 300)) await db.generalInvoice.createMany({ data: c as never })
  const invoiceLines = invoiceRows.flatMap((inv) => inv.lines.map((l) => ({ ...l, invoiceId: inv.id })))
  for (const c of chunk(invoiceLines as never as Array<Record<string, unknown>>, 600)) await db.generalInvoiceLine.createMany({ data: c as never })

  // ---- manifests + NOTOCs for flights that carry AWBs (recent window) ----
  const manifestWindowFrom = new Date(NOW.getTime() - 45 * 86_400_000)
  const byFlight = new Map<string, typeof uldAssignmentsBatch>()
  for (const ua of uldAssignmentsBatch) {
    const list = byFlight.get(ua.flightId) ?? []
    list.push(ua)
    byFlight.set(ua.flightId, list)
  }
  const awbById = new Map(createdAwbs.map((a) => [a.id, a]))
  const flightById = new Map(flights.map((f) => [f.id, f]))
  let manifestCount = 0
  let notocCount = 0
  for (const [flightId, assignments] of byFlight) {
    const flight = flightById.get(flightId)
    if (!flight) continue
    if (flight.std < manifestWindowFrom) continue
    manifestCount += 1
    const rows = assignments.map((ua) => {
      const a = awbById.get(ua.awbId)
      return { number: a?.number ?? '-', pieces: ua.pieces, kg: ua.weightKg, uld: uldRows.find((u) => u.id === ua.uldId)?.code ?? '-', pos: ua.position ?? '-', dgr: false }
    })
    const doc = [
      '='.repeat(72),
      `CARGO MANIFEST · ${flight.flightNo}   ${flight.origin} -> ${flight.destination}`,
      `STD: ${flight.std.toISOString()}   Aircraft: ${flight.aircraftTypeCode}   Status: ${flight.status}`,
      '='.repeat(72),
      'AWB NUMBER        PCS   GW KG    ULD/POS          REMARKS',
      '-'.repeat(72),
      ...rows.map((r) => `${r.number.padEnd(16)} ${String(r.pieces).padStart(3)} ${String(Math.round(r.kg)).padStart(7)} ${r.uld.padEnd(14)} @${r.pos}`),
      '-'.repeat(72),
      `TOTAL AWBs: ${rows.length}  PCS: ${rows.reduce((s, r) => s + r.pieces, 0)}  GW: ${Math.round(rows.reduce((s, r) => s + r.kg, 0))}kg  ULDs: ${assignments.length}`,
      '='.repeat(72),
    ].join('\n')
    await db.manifest.create({ data: { id: nid('man'), flightId, type: 'CARGO_MANIFEST', document: doc, totalPieces: rows.reduce((s, r) => s + r.pieces, 0), totalWeightKg: Math.round(rows.reduce((s, r) => s + r.kg, 0)), totalUlds: assignments.length } })
    if (manifestCount > 260) break // keep the demo lean
  }
  // NOTOC rows for flights carrying DGR AWBs
  const dgrByAwb = new Set(awbsCreate.filter((a) => a.isDgr).map((a) => a.id))
  const notocFlights = new Set<string>()
  for (const ua of uldAssignmentsBatch) {
    if (dgrByAwb.has(ua.awbId)) {
      const flight = flightById.get(ua.flightId)
      if (flight && !notocFlights.has(flight.id) && flight.std > manifestWindowFrom) {
        notocFlights.add(flight.id)
        const awb = awbById.get(ua.awbId)!
        await db.notoc.create({
          data: {
            id: nid('ntc'), flightId: flight.id, items: 1, generatedBy: 'seed-fleet',
            document: [
              `NOTOC · ${flight.flightNo} ${flight.origin}-${flight.destination}`,
              `1. UN 3480 · Lithium ion batteries · Class 9 · PG II · ${awb.pieces} pcs / ${Math.round(awb.chargeableWeightKg)} kg`,
              `   AWB ${awb.number} · ULD as built · CAO: NO · Handling: see IATA DGR LAP 965`,
              `Prepared by: Cargo Ops ${flight.origin} · date ${flight.std.toISOString().slice(0, 10)}`,
            ].join('\n'),
          },
        })
        notocCount += 1
        if (notocCount > 40) break
      }
    }
  }

  // ---- arrival emails sample (shipper/consignee outbox) ----
  const recentDelivered = createdAwbs.filter((a) => a.bucket === 'DLV').slice(-8)
  for (const a of recentDelivered) {
    await db.emailNotification.create({
      data: {
        to: 'ops@alnoorcargo.example', subject: `Cargo arrived · AWB ${a.number} ready at ${a.destination}`,
        body: `Dear Partner,\n\nCargo for AWB ${a.number} (${a.origin} → ${a.destination}) has arrived at ${a.destination} and is ready for collection.\n\nSkyCargo Express FSU Desk`,
        templateCode: 'ARRIVAL_NOTICE', status: 'SENT', awbNumber: a.number, recipientType: 'AGENT', eventStatus: 'ARR',
        sentAt: a.flight?.sta ?? NOW, createdAt: a.flight?.sta ?? NOW,
      },
    })
  }

  // ---- AWB stock next serial ----
  await db.awbStock.update({ where: { id: 'seed-fleet-stock' }, data: { nextSerial: String(awbSerial) } })

  const [awbCount, flightCount, bookingCount, eventCount, uaCount] = await Promise.all([
    db.awb.count(), db.flight.count(), db.booking.count(), db.shipmentEvent.count(), db.uldAssignment.count(),
  ])
  console.log('')
  console.log('[seed-fleet] dataset ready:')
  console.log(`   airports 32 · aircraft ${fleet.length} · ULDs ${uldRows.length}`)
  console.log(`   schedules ${scheduleRows.length} directions · flights ${flightCount} (through 31-Dec-2027)`)
  console.log(`   AWBs ${awbCount} (50/month × 13 months) · bookings ${bookingCount} · FSU events ${eventCount} · ULD build-ups ${uaCount}`)
  console.log(`   house AWBs ${houseRows.length} · discrepancies ${discrepancies.length} · DOs ${doRows.length} · invoices ${invoiceRows.length} · manifests ${manifestCount} · NOTOCs ${notocCount}`)
  console.log(`   done in ${Math.round((Date.now() - t0) / 1000)}s`)
}

main()
  .catch((e) => {
    console.error('[seed-fleet] FAILED:', e)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
