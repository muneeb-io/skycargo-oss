import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { buildCargoManifest, type ManifestAwbRow } from '@/lib/cargo/manifest'

/**
 * GET /api/flights/[id]/manifest · build (and optionally store) the cargo manifest.
 * ?persist=1 also stores a Manifest record.
 * SECURITY FIX (QA-R2): auth-gated · reading needs 'flight.read', persisting
 * the official manifest needs 'flight.manifest' (GHA/airline ops).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    authorizeRead(req, 'flight.read')
    const url = new URL(req.url)
    const persist = url.searchParams.get('persist') === '1'
    if (persist) authorize(req, 'flight.manifest')

    const flight = await db.flight.findUnique({
      where: { id },
      include: {
        bookings: {
          where: { awbId: { not: null }, status: { in: ['CONFIRMED', 'COMPLETED'] } },
          include: {
            awb: true,
            participant: { select: { code: true, name: true } },
          },
          orderBy: { reference: 'asc' },
        },
        uldAssignments: { include: { uld: true } },
      },
    })
    if (!flight) return fail('Flight not found', 404)

    const awbToUld = new Map<string, { uldCode: string; position: string }>()
    for (const a of flight.uldAssignments) {
      if (a.awbId) awbToUld.set(a.awbId, { uldCode: a.uld.code, position: a.position ?? '-' })
    }

    const rows: ManifestAwbRow[] = flight.bookings.map((b) => ({
      awbNumber: b.awb!.number,
      origin: flight.origin,
      destination: flight.destination,
      pieces: b.awb!.pieces,
      grossWeightKg: b.awb!.grossWeightKg,
      chargeableWeightKg: b.awb!.chargeableWeightKg,
      commodityCode: b.awb!.commodityCode,
      specialHandlingCodes: b.awb!.specialHandlingCodes,
      isDgr: b.awb!.isDgr,
      uldCode: awbToUld.get(b.awbId!)?.uldCode ?? null,
      position: awbToUld.get(b.awbId!)?.position ?? null,
      paymentTerms: b.awb!.paymentTerms,
      status: b.awb!.status,
    }))

    const manifest = buildCargoManifest({
      flightNo: flight.flightNo,
      origin: flight.origin,
      destination: flight.destination,
      std: flight.std.toISOString(),
      aircraftType: flight.aircraftTypeCode,
      awbs: rows,
    })

    if (persist && rows.length > 0) {
      await db.manifest.create({
        data: {
          flightId: flight.id,
          type: 'CARGO_MANIFEST',
          document: manifest.text,
          totalPieces: manifest.totalPieces,
          totalWeightKg: manifest.totalGrossWeightKg,
          totalUlds: manifest.totalUlds,
        },
      })
    }

    return ok({ manifest, stored: persist })
  })
}
