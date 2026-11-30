/**
 * One-time repair: ONE Record LogisticsEvent URIs seeded with a NaN epoch
 * suffix (the seed referenced the wrong payload key: 'eventDateTime' instead
 * of 'eventDate'). Recomputes every affected URI from the stored payload.
 *
 * Run: bun scripts/fix-onerecord-uris.ts
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const broken = await db.oneRecordObject.findMany({ where: { type: 'LogisticsEvent', uri: { contains: 'NaN' } } })
  console.log(`broken rows: ${broken.length}`)
  let fixed = 0
  for (const row of broken) {
    const payload = JSON.parse(row.payload) as { eventCode?: string; eventDate?: string }
    const base = row.uri.slice(0, row.uri.indexOf('/events/'))
    const ts = new Date(payload.eventDate ?? '').getTime()
    if (!base || Number.isNaN(ts)) {
      console.log(`SKIP ${row.uri} (payload lacks eventDate)`)
      continue
    }
    const good = `${base}/events/${payload.eventCode}-${ts}`
    await db.oneRecordObject.update({ where: { id: row.id }, data: { uri: good } })
    fixed++
    console.log(`FIXED ${row.uri} -> ${good}`)
  }
  console.log(`done: ${fixed}/${broken.length} repaired`)
}

main().finally(() => db.$disconnect())
