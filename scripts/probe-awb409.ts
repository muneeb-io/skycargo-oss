// probe: why does issueAwb 409 in the round-3 fixture?
import './env-loader'
import { resetDb, seedFixture, jsonReq, DEMO_HEADERS } from '../tests/helpers/fixture'
import { POST as issueAwb } from '../src/app/api/awb/route'

await resetDb()
await seedFixture()
const res = await issueAwb(
  jsonReq('/api/awb', 'POST', { origin: 'LHE', destination: 'JED', pieces: 2, grossWeightKg: 40, volumeM3: 0.2, shipperName: 'S', consigneeName: 'C', agentId: 'AG-7842' }, DEMO_HEADERS.staff),
)
console.log('status:', res.status)
console.log('body:', JSON.stringify(await res.json()).slice(0, 300))
process.exit(0)
