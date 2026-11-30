import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { queueNotification } from '@/lib/notify'

/** POST /api/bookings/[id]/cancel · cancel booking (space released). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    const caller = authorize(req, 'booking.update')
    const booking = await db.booking.findUnique({ where: { id }, include: { participant: true, awb: true } })
    if (!booking) throw new AppError('Booking not found', 404)
    if (caller.role === 'AGENT' && booking.participantId !== caller.participantId) {
      throw new AppError('Forbidden: you can only cancel your own bookings', 403)
    }
    if (booking.awbId) throw new Error('Booking has an AWB issued · cancel via AWB workflow')
    if (['CANCELLED', 'COMPLETED'].includes(booking.status)) throw new Error(`Booking already ${booking.status}`)

    const updated = await db.booking.update({ where: { id }, data: { status: 'CANCELLED' } })
    await queueNotification('BOOKING_CANCELLED', booking.participant.email ?? 'ops@skycargo.example', {
      reference: booking.reference,
      agent: booking.participant.name,
      route: `${booking.origin}-${booking.destination}`,
    })
    return ok({ booking: updated })
  })
}
