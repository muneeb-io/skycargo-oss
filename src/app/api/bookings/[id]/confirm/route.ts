import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { queueNotification } from '@/lib/notify'

/**
 * POST /api/bookings/[id]/confirm
 * Re-validates capacity at confirmation time, confirms the booking,
 * and queues the booking confirmation email to the agent.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params
    const caller = authorize(req, 'booking.update')
    const booking = await db.booking.findUnique({
      where: { id },
      include: { flight: { include: { bookings: { where: { status: { in: ['PENDING', 'CONFIRMED', 'COMPLETED'] } } } } }, participant: true },
    })
    if (!booking) throw new AppError('Booking not found', 404)
    if (caller.role === 'AGENT' && booking.participantId !== caller.participantId) {
      throw new AppError('Forbidden: you can only confirm your own bookings', 403)
    }
    if (booking.status !== 'PENDING') throw new Error(`Booking is ${booking.status}, only PENDING can be confirmed`)

    // capacity re-check at confirmation
    if (booking.flight) {
      const bookedWeight = booking.flight.bookings.reduce((s, b) => s + b.grossWeightKg, 0)
      if (bookedWeight > booking.flight.maxPayloadKg) {
        throw new Error(`Capacity exceeded on ${booking.flight.flightNo}: booked ${Math.round(bookedWeight)} kg / max ${booking.flight.maxPayloadKg} kg`)
      }
    }

    const updated = await db.booking.update({ where: { id }, data: { status: 'CONFIRMED' } })

    await queueNotification('BOOKING_CONFIRMED', booking.participant.email ?? 'ops@skycargo.example', {
      reference: booking.reference,
      agent: booking.participant.name,
      route: `${booking.origin}-${booking.destination}`,
      pieces: String(booking.pieces),
      weight: `${booking.grossWeightKg} kg`,
      flight: booking.flight?.flightNo ?? 'To be assigned',
      total: booking.quotedTotalCharge ? `${booking.quotedCurrency} ${booking.quotedTotalCharge.toFixed(2)}` : '-',
    })

    return ok({ booking: updated })
  })
}
