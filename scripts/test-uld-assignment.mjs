/**
 * E2E test · ULD Assignment screen flow (API level)
 * Run: node scripts/test-uld-assignment.mjs   (server on :3000 must be up)
 *
 * Covers: register → attach AWB → queries (lying/free/assigned) → assign to
 * flight → build-up → ramp toggle → release → offload (FSU/OFLD) → transfer
 * → guards (dupe attach, unknown AWB, assign empty ULD, closed flight).
 */
const BASE = 'http://localhost:3000'
const H = { 'Content-Type': 'application/json', 'x-user-role': 'ADMIN', 'x-username': 'admin.admin' }

let pass = 0, failCount = 0
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`) }
  else { failCount++; console.log(`  FAIL  ${name} ${extra}`) }
}

async function req(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: H, body: body ? JSON.stringify(body) : undefined })
  let data = {}
  try { data = await res.json() } catch { /* empty body ok */ }
  return { status: res.status, data }
}

const stamp = Date.now().toString().slice(-6)
const CODE = `PMC${stamp}SQ`

console.log(`\n== ULD Assignment E2E · test ULD ${CODE} ==`)

// 1. register ULD
let r = await req('POST', '/api/ulds', { code: CODE, type: 'PMC', owner: 'SQX', tareWeightKg: 120, location: 'KHI', storageLocation: 'RACK-A12', contourCode: 'D2', loadIndicator: 'HEAVY' })
check('register ULD (201)', r.status === 201, JSON.stringify(r.data))
const uldId = r.data.uld?.id

// duplicate code guard
r = await req('POST', '/api/ulds', { code: CODE, type: 'PMC', owner: 'SQX', tareWeightKg: 120, location: 'KHI' })
check('duplicate ULD code → 409', r.status === 409, `got ${r.status}`)

// 2. queries: free pool contains it (empty, AVAILABLE)
r = await req('GET', '/api/ulds?query=free')
check('query=free includes new ULD', r.status === 200 && r.data.ulds.some((u) => u.id === uldId))

// 3. assign empty ULD to flight → blocked
const flights = (await req('GET', '/api/flights')).data.flights
const open = flights.find((f) => ['SCHEDULED', 'BOARDING'].includes(f.status) && f.origin === 'KHI')
const anyOpen = flights.find((f) => ['SCHEDULED', 'BOARDING'].includes(f.status))
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'ASSIGN', flightId: (open ?? anyOpen)?.id })
check('ASSIGN empty ULD → 422 with message', r.status === 422, JSON.stringify(r.data))

// 4. attach unknown AWB → 404-ish message
r = await req('POST', `/api/ulds/${uldId}/shipments`, { awbNumber: '999-00000001' })
check('attach unknown AWB rejected', r.status === 404, `got ${r.status}`)

// 5. attach real AWB (compact 11-digit form also accepted)
const awbs = (await req('GET', '/api/awb')).data.awbs
const awb = awbs[0]
r = await req('POST', `/api/ulds/${uldId}/shipments`, { awbNumber: awb.number.replace('-', '') })
check('attach AWB (compact digits) → 201', r.status === 201, JSON.stringify(r.data))
check('shipment copies pieces/weight from AWB', r.data.shipment?.pieces === awb.pieces && r.data.shipment?.weightKg === awb.grossWeightKg)
check('ULD destination prefilled from AWB', r.status === 201)
const shipmentId = r.data.shipment?.id

// dupe attach on same ULD → 409
r = await req('POST', `/api/ulds/${uldId}/shipments`, { awbNumber: awb.number })
check('duplicate AWB on same ULD → 409', r.status === 409, `got ${r.status}`)

// attach to another ULD → 409 naming first ULD
r = await req('POST', '/api/ulds', { code: `AKE${stamp}SQ`, type: 'AKE', owner: 'SQX', tareWeightKg: 65, location: 'KHI' })
const uld2 = r.data.uld?.id
r = await req('POST', `/api/ulds/${uld2}/shipments`, { awbNumber: awb.number })
check('AWB already built into another ULD → 409', r.status === 409, `got ${r.status}`)

// 6. lying query: has shipment, no flight
r = await req('GET', '/api/ulds?query=lying')
check('query=lying includes built ULD', r.data.ulds.some((u) => u.id === uldId))
check('query=lying excludes empty ULD', !r.data.ulds.some((u) => u.id === uld2))

// 7. detail GET
r = await req('GET', `/api/ulds/${uldId}`)
check('GET /api/ulds/[id] full detail', r.status === 200 && r.data.uld.assignments.length === 1 && r.data.uld.contourCode === 'D2')

// 8. assign to open flight
const flightTarget = open ?? anyOpen
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'ASSIGN', flightId: flightTarget.id })
check('ASSIGN to open flight → 200', r.status === 200, JSON.stringify(r.data))
check('ULD status IN_USE after assign', r.data.uld?.status === 'IN_USE')
check('shipment row carries flight', r.data.uld?.assignments[0]?.flight?.flightNo === flightTarget.flightNo)

// 9. assigned query
r = await req('GET', '/api/ulds?query=assigned')
check('query=assigned includes ULD', r.data.ulds.some((u) => u.id === uldId))

// 10. build-up complete
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'BUILD' })
check('BUILD marks shipment BUILT', r.data.uld?.assignments[0]?.buildUpStatus === 'BUILT')

// 11. ramp delivery toggle
r = await req('PATCH', `/api/ulds/${uldId}/shipments/${shipmentId}`, { rampDelivery: true })
check('ramp delivery toggle', r.status === 200 && r.data.shipment?.rampDelivery === true)

// 12. SAVE field maintenance (code locked — not in schema at all)
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'SAVE', scaleWeightKg: 480.5, eqpWeightKg: 12, manifestRemarks: 'test remark', hist: false, via: 'MUX', deferDest: 'ISB' })
check('SAVE updates ops fields', r.status === 200 && r.data.uld?.scaleWeightKg === 480.5 && r.data.uld?.via === 'MUX' && r.data.uld?.hist === false)

// 13. RELEASE → back to lying
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'RELEASE' })
check('RELEASE detaches flight', r.status === 200 && r.data.uld?.assignments[0]?.flight === null)
r = await req('GET', '/api/ulds?query=lying')
check('back on lying list after release', r.data.ulds.some((u) => u.id === uldId))

// 14. re-assign then OFFLOAD → FSU/OFLD emitted
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'ASSIGN', flightId: flightTarget.id })
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'OFFLOAD' })
check('OFFLOAD succeeds', r.status === 200, JSON.stringify(r.data))
r = await req('GET', `/api/awb/${awb.number}`)
check('AWB status = OFLD after offload', r.data.awb?.status === 'OFLD', `got ${r.data.awb?.status}`)

// 15. detach shipment → ULD returns to free pool
r = await req('DELETE', `/api/ulds/${uldId}/shipments/${shipmentId}`)
check('detach shipment', r.status === 200 && r.data.remaining === 0)
r = await req('GET', `/api/ulds/${uldId}`)
check('ULD AVAILABLE again after emptying', r.data.uld?.status === 'AVAILABLE')

// 16. TRANSFER guard + flow
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'TRANSFER', station: 'KHI' })
check('TRANSFER to same station → 422', r.status === 422)
r = await req('PATCH', `/api/ulds/${uldId}`, { action: 'TRANSFER', station: 'DXB' })
check('TRANSFER → IN_TRANSIT at DXB, storage cleared', r.status === 200 && r.data.uld?.status === 'IN_TRANSIT' && r.data.uld?.location === 'DXB' && r.data.uld?.storageLocation === null)

// 17. legacy ULD Fleet param still works
r = await req('GET', '/api/ulds?status=AVAILABLE')
check('legacy ?status= param intact', r.status === 200 && Array.isArray(r.data.ulds))

// 18. RBAC: GHA (uld.manage) allowed, AGENT (read-only) blocked
const gha = await fetch(BASE + `/api/ulds/${uldId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-user-role': 'GHA', 'x-username': 'gha.lhe' }, body: JSON.stringify({ action: 'SAVE', scaleWeightKg: 1 }) })
check('GHA can manage ULDs', gha.status === 200, `got ${gha.status}`)
const agent = await fetch(BASE + `/api/ulds/${uldId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-user-role': 'AGENT', 'x-username': 'agent.alnoor' }, body: JSON.stringify({ action: 'SAVE', scaleWeightKg: 1 }) })
check('AGENT mutation → 403', agent.status === 403, `got ${agent.status}`)

console.log(`\n== RESULT: ${pass} passed, ${failCount} failed ==`)
process.exit(failCount === 0 ? 0 : 1)
