import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { generateNotoc, type NotocItem, type DgrDetails } from '@/lib/cargo/notoc'
import { safeJsonParse } from '@/lib/utils'

/**
 * POST /api/flights/[id]/notoc · generate the Notification to Captain
 * from all DGR shipments manifested on this flight.
 * SECURITY FIX (QA-R2): was unauthenticated · NOTOC is a legal DGR document
 * issued by airline ops ('flight.notoc').
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    const caller = authorize(req, 'flight.notoc')
    const flight = await db.flight.findUnique({
      where: { id },
      include: {
        bookings: {
          where: { awbId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } },
          include: { awb: true },
        },
        uldAssignments: { include: { uld: true } },
      },
    })
    if (!flight) return fail('Flight not found', 404)

    const awbToUld = new Map<string, { uldCode: string; position: string }>()
    for (const a of flight.uldAssignments) {
      if (a.awbId) awbToUld.set(a.awbId, { uldCode: a.uld.code, position: a.position ?? '-' })
    }

    const items: NotocItem[] = []
    for (const b of flight.bookings) {
      const awb = b.awb!
      if (!awb.isDgr || !awb.dgrDetails) continue
      const dgr = safeJsonParse<DgrDetails>(awb.dgrDetails, { un: 0, class: '', pg: '', properShippingName: 'undocumented DG', quantityKg: 0, packingGroup: 'III' } as unknown as DgrDetails)
      items.push({
        awbNumber: awb.number,
        dgr,
        uld: awbToUld.get(awb.id),
        stationOfLoading: flight.origin,
        stationOfUnloading: flight.destination,
      })
    }

    // QA FIX (IATA NOTOC standard): the preparation certification must carry
    // the issuing user's printed NAME and STAFF/EMPLOYEE NUMBER — resolve the
    // caller's User record; fall back to the login id when no HR record exists.
    const dbUser = caller.username ? await db.user.findUnique({ where: { username: caller.username }, select: { name: true, employeeNo: true, role: true, jobTitle: true } }) : null
    const preparedBy = {
      name: dbUser?.name || caller.username || 'Unknown',
      staffNumber: dbUser?.employeeNo || null,
      role: dbUser?.jobTitle || dbUser?.role || caller.role,
    }

    const doc = generateNotoc(
      {
        flightNo: flight.flightNo,
        date: flight.std.toISOString().slice(0, 10),
        aircraftType: flight.aircraftTypeCode,
        portOfLoading: flight.origin,
      },
      items,
      preparedBy,
    )

    const notoc = await db.notoc.create({
      data: { flightId: flight.id, document: doc.text, items: doc.totalItems, generatedBy: caller.username ?? 'system' },
    })

    return ok({ notoc, document: doc, preparedBy }, 201)
  })
}

/** GET /api/flights/[id]/notoc · latest stored NOTOC. SECURITY FIX (QA-R2): auth-gated. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    authorizeRead(req, 'flight.read')
    const notoc = await db.notoc.findFirst({ where: { flightId: id }, orderBy: { createdAt: 'desc' } })
    if (!notoc) return fail('No NOTOC generated for this flight yet', 404)
    return ok({ notoc })
  })
}
