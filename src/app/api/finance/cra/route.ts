import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'

/**
 * CRA · CARGO REVENUE ACCOUNTING (Finance).
 *
 * GET /api/finance/cra?period=YYYY-MM  -> the period's revenue accounting:
 *
 *  · LINE      : one row per AWB — freight revenue (weight + valuation),
 *                other charges split agent/carrier, agent commission
 *                (participant IATA commission %), NET revenue to the airline.
 *  · BY FLIGHT : revenue rolled up per operating flight (revenue flies with
 *                the aircraft — recognition follows the flight's STD, falling
 *                back to AWB issue date for not-yet-flown cargo).
 *  · BY ACCOUNT: revenue + commission per booking agent (settlement view).
 *  · SETTLEMENT: CASS-settled vs direct-billed split.
 *
 * Commissions flow to the booking agent (participant.iataCommissionPct);
 * other-charges-due-agent pass through and are excluded from airline revenue.
 */

export async function GET(req: Request) {
  return handler(async () => {
    await authorize(req, 'report.read')
    const url = new URL(req.url)
    const period = url.searchParams.get('period') ?? new Date().toISOString().slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(period)) throw new AppError('period must be YYYY-MM', 422)

    const awbs = await db.awb.findMany({
      include: {
        agent: { select: { code: true, name: true, iataCommissionPct: true, cassAgent: true } },
        booking: { include: { flight: { select: { id: true, flightNo: true, std: true, origin: true, destination: true, status: true } } } },
        uldAssignments: { include: { flight: { select: { id: true, flightNo: true, std: true, origin: true, destination: true, status: true } } } },
      },
    })

    // revenue recognition date: the flight STD the cargo flew / will fly,
    // else the AWB issue date (walk-in, unassigned)
    const recognizeAt = (a: (typeof awbs)[number]): Date | null => {
      const flight = a.booking?.flight ?? a.uldAssignments[0]?.flight
      return flight ? new Date(flight.std) : new Date(a.createdAt)
    }

    const inPeriod = awbs.filter((a) => recognizeAt(a)?.toISOString().slice(0, 7) === period)

    const lines = inPeriod.map((a) => {
      const flight = a.booking?.flight ?? a.uldAssignments[0]?.flight ?? null
      const commissionPct = a.agent?.iataCommissionPct ?? 0
      const freightRevenue = a.weightCharge + a.valuationCharge
      const carrierOther = a.otherChargesDueCarrier
      // commission applies to freight revenue only (IATA CASS rule)
      const commission = Math.round(freightRevenue * commissionPct) / 100
      const netRevenue = Math.round((freightRevenue - commission + carrierOther) * 100) / 100
      return {
        awbNumber: a.number,
        route: `${a.origin}-${a.destination}`,
        flightNo: flight?.flightNo ?? null,
        flightStd: flight ? new Date(flight.std).toISOString() : null,
        flightStatus: flight?.status ?? null,
        agentCode: a.agent?.code ?? null,
        agentName: a.agent?.name ?? null,
        chargeableWeightKg: a.chargeableWeightKg,
        pieces: a.pieces,
        currency: a.currency,
        weightCharge: a.weightCharge,
        valuationCharge: a.valuationCharge,
        otherDueAgent: a.otherChargesDueAgent,
        otherDueCarrier: a.otherChargesDueCarrier,
        totalCharge: a.totalCharge,
        commissionPct,
        commission,
        netRevenue,
        paymentTerms: a.paymentTerms,
        cassSettled: a.cassSettled,
        status: a.status,
        recognizedAt: recognizeAt(a)?.toISOString() ?? null,
      }
    })

    const round = (n: number) => Math.round(n * 100) / 100
    const summary = {
      period,
      awbCount: lines.length,
      freightRevenue: round(lines.reduce((s, l) => s + l.weightCharge + l.valuationCharge, 0)),
      otherRevenue: round(lines.reduce((s, l) => s + l.otherDueCarrier, 0)),
      commissions: round(lines.reduce((s, l) => s + l.commission, 0)),
      netRevenue: round(lines.reduce((s, l) => s + l.netRevenue, 0)),
      prepaid: round(lines.filter((l) => l.paymentTerms === 'PREPAID').reduce((s, l) => s + l.totalCharge, 0)),
      collect: round(lines.filter((l) => l.paymentTerms === 'COLLECT').reduce((s, l) => s + l.totalCharge, 0)),
      cassSettled: round(lines.filter((l) => l.cassSettled).reduce((s, l) => s + l.totalCharge, 0)),
      pendingSettlement: round(lines.filter((l) => !l.cassSettled).reduce((s, l) => s + l.totalCharge, 0)),
    }

    const byFlightMap = new Map<string, { flightNo: string; std: string; status: string; awbCount: number; chargeableKg: number; revenue: number; commission: number; net: number }>()
    for (const l of lines) {
      const key = l.flightNo ?? 'NOT-FLOWN'
      const row = byFlightMap.get(key) ?? { flightNo: key, std: l.flightStd ?? '', status: l.flightStatus ?? '-', awbCount: 0, chargeableKg: 0, revenue: 0, commission: 0, net: 0 }
      row.awbCount += 1
      row.chargeableKg += l.chargeableWeightKg
      row.revenue = round(row.revenue + l.weightCharge + l.valuationCharge + l.otherDueCarrier)
      row.commission = round(row.commission + l.commission)
      row.net = round(row.net + l.netRevenue)
      byFlightMap.set(key, row)
    }

    const byAccountMap = new Map<string, { agentCode: string; agentName: string; awbCount: number; revenue: number; commission: number; net: number; settled: number; outstanding: number }>()
    for (const l of lines) {
      const key = l.agentCode ?? 'WALK-IN'
      const row = byAccountMap.get(key) ?? { agentCode: key, agentName: l.agentName ?? 'Walk-in customer', awbCount: 0, revenue: 0, commission: 0, net: 0, settled: 0, outstanding: 0 }
      row.awbCount += 1
      row.revenue = round(row.revenue + l.weightCharge + l.valuationCharge + l.otherDueCarrier)
      row.commission = round(row.commission + l.commission)
      row.net = round(row.net + l.netRevenue)
      if (l.cassSettled) row.settled = round(row.settled + l.totalCharge)
      else row.outstanding = round(row.outstanding + l.totalCharge)
      byAccountMap.set(key, row)
    }

    return ok({
      summary,
      lines: lines.sort((a, b) => (b.recognizedAt ?? '').localeCompare(a.recognizedAt ?? '')),
      byFlight: [...byFlightMap.values()].sort((a, b) => a.flightNo.localeCompare(b.flightNo)),
      byAccount: [...byAccountMap.values()].sort((a, b) => b.revenue - a.revenue),
    })
  })
}
