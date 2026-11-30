/**
 * Seed the IATA manual registry (ICHM workflow Phase 0) + ODLN component
 * catalog (Phase 1). Idempotent — safe to run repeatedly.
 *   bun scripts/seed_ichm.ts
 */
import { PrismaClient } from '@prisma/client'
import { ODLN_COMPONENTS } from '../src/lib/cargo/odln'

const db = new PrismaClient()

async function main() {
  // ---- ICHM Edition 8 (user-supplied OCR copy) · latest known = Ed 10 (2026) ----
  await db.iataManual.upsert({
    where: { code_edition: { code: 'ICHM', edition: 8 } },
    update: {
      latestKnownEdition: 10,
      latestKnownEffective: '2026-01-01',
      updateStatus: 'UPDATE_REQUIRED',
    },
    create: {
      code: 'ICHM',
      title: 'IATA Cargo Handling Manual',
      edition: 8,
      effectiveFrom: '2024-01-01',
      effectiveTo: '2024-12-31',
      source: 'upload',
      latestKnownEdition: 10,
      latestKnownEffective: '2026-01-01',
      updateStatus: 'UPDATE_REQUIRED',
      sectionsCount: 124,
      notes: 'OCR copy parts 1-7 ingested; parts 8-13 pending. Ed 9 (2025) + Ed 10 (2026) exist; refresh when a newer copy is supplied.',
    },
  })

  // ---- TACT (operator-supplied June 2019 training extract) ----
  // IATA discontinued the paper TACT Tariff Manuals with the October 2021
  // edition; the live product is TACT Online (real-time). The CALCULATION
  // RULES from the uploaded document are edition-stable and implemented in
  // src/lib/iata/tact.ts; live RATE DATA stays in the Rates module.
  await db.iataManual.upsert({
    where: { code_edition: { code: 'TACT', edition: 2019 } },
    update: {
      latestKnownEdition: 2021,
      latestKnownEffective: '2021-10-01',
      updateStatus: 'CURRENT',
      notes:
        'Paper TACT manuals discontinued Oct 2021 → TACT Online (real-time). Rules engine (chargeable weight, divisors 6000/366/166, BEW, class rates 3.7, precedence 3.3) implemented in src/lib/iata/tact.ts and covered by 31 deck-example unit tests. Rate data lives in the Rates module.',
    },
    create: {
      code: 'TACT',
      title: 'The Air Cargo Tariff & Rules (TACT)',
      edition: 2019,
      effectiveFrom: '2019-06-01',
      effectiveTo: '2021-10-01',
      source: 'upload',
      latestKnownEdition: 2021,
      latestKnownEffective: '2021-10-01',
      updateStatus: 'CURRENT',
      sectionsCount: 4,
      notes:
        'Paper TACT manuals discontinued Oct 2021 → TACT Online (real-time). Rules engine (chargeable weight, divisors 6000/366/166, BEW, class rates 3.7, precedence 3.3) implemented in src/lib/iata/tact.ts and covered by 31 deck-example unit tests. Rate data lives in the Rates module.',
    },
  })

  // ---- ODLN component catalog (ICHM Appendix F template) ----
  for (const c of ODLN_COMPONENTS) {
    await db.odlnLimit.upsert({
      where: { uldType_component_limitType: { uldType: c.kind, component: `${c.code} ${c.component}`, limitType: 'VISUAL' } },
      update: { notes: c.limits },
      create: {
        uldType: c.kind,
        component: `${c.code} ${c.component}`,
        limitType: 'VISUAL',
        // 2.54 cm (1 inch) is the one limit the ICHM fixes itself (extrusion/roof deflection);
        // all other numeric limits are manufacturer-specific (XXX in the template).
        maxValueCm: c.code === 'EB' || c.code === 'SP' || c.code === 'EP' ? 2.54 : null,
        repairable: true,
        notes: c.limits,
      },
    })
  }
  console.log(`ICHM registry seeded (Ed 8, UPDATE_REQUIRED -> Ed 10) + ${ODLN_COMPONENTS.length} ODLN components`)
}

main().finally(() => db.$disconnect())
