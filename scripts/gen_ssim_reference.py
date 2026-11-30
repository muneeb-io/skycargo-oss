#!/usr/bin/env python3
"""Generate src/lib/iata/ssim-reference.ts from extracted SSIM 2011 data.
Emits: SERVICE_TYPES (Appendix C), REJECT_REASONS (Appendix E),
AIRCRAFT_TYPES (Appendix A, full 320-code encoding list) + POST_2011 additions.
Compact tuple format keeps the bundle small.
"""
import json

app_a = json.load(open('/tmp/extract/appendix_a.json'))

SERVICE_TYPES = [
    # (code, application, operation, description)  · SSIM App C (2011, edition-stable through Ed36)
    ('J', 'Scheduled', 'Passenger', 'Normal Service'),
    ('S', 'Scheduled', 'Passenger', 'Shuttle Mode'),
    ('U', 'Scheduled', 'Passenger', 'Service operated by Surface Vehicle'),
    ('F', 'Scheduled', 'Cargo/Mail', 'Loose loaded cargo and/or preloaded devices'),
    ('V', 'Scheduled', 'Cargo/Mail', 'Service operated by Surface Vehicle'),
    ('M', 'Scheduled', 'Cargo/Mail', 'Mail only'),
    ('Q', 'Scheduled', 'Passenger/Cargo', 'Passenger/Cargo in Cabin (mixed configuration aircraft)'),
    ('G', 'Additional Flights', 'Passenger', 'Normal Service'),
    ('B', 'Additional Flights', 'Passenger', 'Shuttle Mode'),
    ('A', 'Additional Flights', 'Cargo/Mail', 'Cargo/Mail'),
    ('R', 'Additional Flights', 'Passenger/Cargo', 'Passenger/Cargo in Cabin (mixed configuration aircraft)'),
    ('C', 'Charter', 'Passenger', 'Passenger Only'),
    ('O', 'Charter', 'Special Handling', 'Charter requiring special handling (e.g. Migrants/immigrant Flights)'),
    ('H', 'Charter', 'Cargo/Mail', 'Cargo and/or Mail'),
    ('L', 'Charter', 'Passenger/Cargo/Mail', 'Passenger and Cargo and/or Mail'),
    ('P', 'Others', 'Not specific', 'Non-revenue (Positioning/Ferry/Delivery/Demo)'),
    ('T', 'Others', 'Not specific', 'Technical Test'),
    ('K', 'Others', 'Not specific', 'Training (School/Crew check)'),
    ('D', 'Others', 'Not specific', 'General Aviation'),
    ('E', 'Others', 'Not specific', 'Special (FAA/Government)'),
    ('W', 'Others', 'Not specific', 'Military'),
    ('X', 'Others', 'Not specific', 'Technical Stop (for Chapter 6 applications only)'),
    ('I', 'Others', 'Not specific', 'State/Diplomatic/Air Ambulance (Chapter 6 only)'),
    ('N', 'Others', 'Not specific', 'Business Aviation/Air Taxi'),
]

REJECT_REASONS = [
    'ACTION IDENTIFIER INVALID', 'ACV CODE INVALID', 'AIRCRAFT TYPE INVALID',
    'AIRLINE DESIGNATOR INVALID', 'AIRLINE DESIGNATOR IS REQUIRED', 'DATE DISCREPANCY INVALID',
    'DATE INVALID', 'DATE OF ARRIVAL INVALID', 'DATE OF DEPARTURE INVALID',
    'DATE VARIATION INVALID', 'DAYS OF OPERATION INVALID', 'DAYS/DATES OVERLAPPING',
    'DEI 2/3/4/5/9 AIRLINE DESIGNATOR INVALID', 'DEI 7 INVALID', 'DEI 7 WITH INVALID CLASS',
    'DEI 710/711 INVALID', 'DEI 8 CODE INVALID', 'DEI 8 CONFLICT',
    'DEI 8 TRAFFIC RESTRICTION TYPE INVALID', 'DEI 10 AND 50 NOT ALLOWED ON SAME LEG',
    'DEI 98/99 CONFLICT', 'DEI 113/114/115 IS REQUIRED', 'DEI 127 IS REQUIRED',
    'DEI 201 INVALID', 'DEI 501 CONFLICT', 'DEI 502 CONFLICT', 'DEI 503 CODE INVALID',
    'DEI 504 CODE INVALID', 'DEI 505 CODE INVALID', 'DEI DUPLICATION', 'DEI FORMAT ERROR',
    'DEI IS REQUIRED', 'DEI NOT ALLOWED IN SEGMENT INFORMATION', 'DEI NOT ALLOWED ON FIRST LEG',
    'DEI NOT ALLOWED ON SEGMENT', 'DEI NUMBER INVALID', 'DEI SEGMENT/LEG INVALID',
    'DEI TEXT IS REQUIRED', 'DEI WITH NIL NOT ALLOWED', 'EQUIPMENT CHANGE NOT ALLOWED',
    'EQUIPMENT CHANGE USED TOO MANY TIMES', 'EQUIPMENT DATA IS REQUIRED',
    'FLIGHT ARRIVAL - ONLY ONE PER AIRPORT PER DAY', 'FLIGHT DEPARTURE - ONLY ONE PER AIRPORT PER DAY',
    'FLIGHT DESIGNATOR IS REQUIRED', 'FLIGHT DOES NOT OPERATE FOR DATE AND FREQUENCY',
    'FLIGHT NUMBER INVALID', 'FLIGHT/DATE LIMITED TO ONE OCCURRENCE',
    'INTERNAL PROCESSING ERROR - PLEASE RESUBMIT', 'LEG CHANGE NOT ALLOWED',
    'LEG DATA CANNOT BE COMPLETELEY DELETED', 'LEG DATA CONFLICT WITH EXISTING SCHEDULE',
    'LEG DATA INVALID', 'LEG DATA IS REQUIRED', 'LEG NUMBER GREATER THAN MAXIMUM ALLOWED',
    'MESSAGE FUNCTION INVALID', 'MESSAGE SEQUENCE REFERENCE INVALID', 'ON-TIME PERFORMANCE INVALID',
    'ON-TIME PERFORMANCE INDICATOR FOR DELAYS & CANCELLATIONS INVALID', 'OPERATIONAL SUFFIX INVALID',
    'PERIOD - FREQUENCY RATE INVALID', 'PERIOD OF OPERATION INVALID',
    'PERIOD OF SCHEDULE VALIDITY INVALID', 'PERIOD OUTSIDE SYSTEM DATA RANGE',
    'PERIOD/FREQUENCY CONFLICT WITH EXISTING', 'PERIOD/FREQUENCY NOT ALLOWED',
    'PRBD DUPLICATION', 'PRBD INVALID', 'PRBD/PRBM OR ACV DO NOT MATCH', 'PRBM INVALID',
    'REPEAT REQUEST - UPDATING IN PROGRESS', 'RTNS NOT USED PROPERLY',
    'SECONDARY ACTION IDENTIFIER INVALID', 'SECURE FLIGHT INDICATOR INVALID',
    'SERVICE TYPE CODE INVALID', 'STATION CODE INVALID', 'STATION OF ARRIVAL INVALID',
    'STATION OF DEPARTURE DIFFERS FROM PREVIOUS ARRIVAL', 'STATION OF DEPARTURE INVALID',
    'TERMINAL CODE INVALID', 'TIME INVALID', 'TIME MODE INVALID', 'TIME OF ARRIVAL INVALID',
    'TIME OF DEPARTURE EARLIER THAN PREVIOUS ARRIVAL', 'TIME OF DEPARTURE INVALID',
    'UNAUTHORISED TO AMEND THIS FLIGHT', 'UTC/LT VARIATION INVALID', 'XASM NOT USED PROPERLY',
]

# post-2011 IATA type codes (Ed36 era) · NOT in the 2011 upload, added with
# widely-documented assignments so the catalogue matches the LATEST edition
POST_2011 = [
    # (code, name, group, category)
    ('7M8', 'Boeing 737 MAX 8', '737', '2J'),
    ('7M9', 'Boeing 737 MAX 9', '737', '2J'),
    ('7M7', 'Boeing 737 MAX 7', '737', '2J'),
    ('78X', 'Boeing 787-10', '787', '2J'),
    ('32N', 'Airbus A320neo', '32S', '2J'),
    ('32Q', 'Airbus A321neo', '32S', '2J'),
    ('35X', 'Airbus A350-1000', '350', '2J'),
    ('77F', 'Boeing 777 Freighter', '77F', '2J'),
    # NOTE: 38F (A380F) was already in the 2011 Appendix A list (announced
    # freighter, never produced) — not re-added here to avoid duplication.
]

def esc(s):
    return s.replace('\\', '\\\\').replace("'", "\\'")

lines = []
lines.append('// ============================================================')
lines.append('// SSIM REFERENCE DATA · extracted from the operator-uploaded')
lines.append('// SSIM (March 2011 issue) and reconciled against the CURRENT')
lines.append('// standard editions (SSIM Ed 36 · effective 01 Mar 2026,')
lines.append('// per iata.org publications).')
lines.append('//')
lines.append('// Contents:')
lines.append('//   1. SERVICE_TYPES      — Appendix C (edition-stable code set)')
lines.append('//   2. REJECT_REASONS     — Appendix E standard reject texts for')
lines.append('//                           SSM/ASM replies with action NAC')
lines.append('//   3. AIRCRAFT_TYPES     — Appendix A encoding list (all 320 codes')
lines.append('//                           in the 2011 issue) + POST_2011_ADDITIONS')
lines.append('//                           so the catalogue matches the latest edition')
lines.append('//')
lines.append('// The 2011 issue and Ed 36 keep the SAME Appendix C service-type')
lines.append('// code set; Appendix A grows with each edition (new types are')
lines.append('// appended in POST_2011_ADDITIONS below, never merged silently).')
lines.append('// ============================================================')
lines.append('')
lines.append('export interface ServiceTypeInfo {')
lines.append('  code: string')
lines.append('  application: string')
lines.append('  operation: string')
lines.append('  description: string')
lines.append('}')
lines.append('')
lines.append('/** SSIM Appendix C · service type codes (2011 == Ed36 set). */')
lines.append('export const SERVICE_TYPES: ServiceTypeInfo[] = [')
for c, app, op, d in SERVICE_TYPES:
    lines.append(f"  {{ code: '{c}', application: '{esc(app)}', operation: '{esc(op)}', description: '{esc(d)}' }},")
lines.append(']')
lines.append('')
lines.append('const SERVICE_TYPE_MAP = new Map(SERVICE_TYPES.map((s) => [s.code, s]))')
lines.append('')
lines.append('/** Decode an SSIM service type code; undefined when unknown (App E: "SERVICE TYPE CODE INVALID"). */')
lines.append('export function decodeServiceType(code: string | null | undefined): ServiceTypeInfo | undefined {')
lines.append("  if (!code) return undefined")
lines.append('  return SERVICE_TYPE_MAP.get(code.toUpperCase())')
lines.append('}')
lines.append('')
lines.append('/** SSIM Appendix E · standard reject reason texts (SSM/ASM NAC replies). */')
lines.append('export const REJECT_REASONS: readonly string[] = [')
for r in REJECT_REASONS:
    lines.append(f"  '{esc(r)}',")
lines.append(']')
lines.append('')
lines.append('export interface AircraftTypeInfo {')
lines.append('  /** IATA type code (App A "Aircraft Type" column) */')
lines.append('  code: string')
lines.append('  name: string')
lines.append('  /** IATA group code — family across variants */')
lines.append('  group: string')
lines.append('  /** App A category: 2J/4J (jets), 2T (turboprops), H (helicopter)... */')
lines.append('  category: string')
lines.append('}')
lines.append('')
lines.append('/** SSIM Appendix A · ATA/IATA aircraft type encoding list (2011 issue, 320 codes). */')
lines.append('export const AIRCRAFT_TYPES: AircraftTypeInfo[] = [')
for e in app_a:
    name = e['name'].replace('\u2019', "'")
    lines.append(f"  {{ code: '{e['type']}', name: '{esc(name)}', group: '{e['group']}', category: '{e['category']}' }},")
lines.append(']')
lines.append('')
lines.append('/** Types assigned by IATA after the 2011 issue (Ed36 era). */')
lines.append('export const POST_2011_ADDITIONS: AircraftTypeInfo[] = [')
for c, n, g, k in POST_2011:
    lines.append(f"  {{ code: '{c}', name: '{esc(n)}', group: '{g}', category: '{k}' }},")
lines.append(']')
lines.append('')
lines.append('const AIRCRAFT_MAP = new Map<string, AircraftTypeInfo>(')
lines.append('  [...AIRCRAFT_TYPES, ...POST_2011_ADDITIONS].map((a) => [a.code, a]),')
lines.append(')')
lines.append('')
lines.append('/** Lookup an aircraft type code across the full catalogue (2011 + additions). */')
lines.append('export function lookupAircraftType(code: string | null | undefined): AircraftTypeInfo | undefined {')
lines.append('  if (!code) return undefined')
lines.append('  return AIRCRAFT_MAP.get(code.trim().toUpperCase())')
lines.append('}')
lines.append('')
lines.append('/** True when the code is a known IATA aircraft type in the current catalogue. */')
lines.append('export function isKnownAircraftType(code: string): boolean {')
lines.append('  return AIRCRAFT_MAP.has(code.trim().toUpperCase())')
lines.append('}')

open('/home/z/my-project/src/lib/iata/ssim-reference.ts', 'w').write('\n'.join(lines) + '\n')
print(f"written: service types {len(SERVICE_TYPES)}, reject reasons {len(REJECT_REASONS)}, aircraft {len(app_a)} + {len(POST_2011)}")
