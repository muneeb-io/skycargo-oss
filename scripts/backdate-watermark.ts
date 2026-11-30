// Backdate the ONE Record auto-sync watermark so the server-side
// scheduler (tick = 60s, interval = 15 min) becomes immediately due.
// Proof-of-life test for instrumentation.ts → lib/cargo/autosync worker.
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const past = new Date(Date.now() - 20 * 60_000)
await db.setting.update({
  where: { key: 'onr_auto_sync_last_run' },
  data: { value: past.toISOString() },
})
console.log('watermark backdated to', past.toISOString())
await db.$disconnect()
